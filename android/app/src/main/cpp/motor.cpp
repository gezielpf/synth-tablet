// Motor de som nativo do Synth Tablet: FluidSynth (o mesmo motor do notebook) tocando pelo
// Oboe, o caminho de audio de baixo atraso do Android, numa linha de prioridade de tempo real.
#include <jni.h>
#include <oboe/Oboe.h>
#include <fluidsynth.h>
#include <android/log.h>
#include <atomic>
#include <cstring>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <time.h>
#include "reverb_leve.h"
#include <sched.h>
#include <unistd.h>
#include <cstdio>
#include <vector>

#define LOG(...) __android_log_print(ANDROID_LOG_INFO, "SynthMotor", __VA_ARGS__)

static fluid_settings_t *st = nullptr;
static fluid_synth_t *sy = nullptr;
static std::shared_ptr<oboe::AudioStream> stream;
static std::mutex mStream;
static int taxa = 0;
static std::atomic<int> bursts{2};          // tamanho do buffer em "rajadas" do aparelho
static std::atomic<int> reaberturas{0};
static std::atomic<long long> xrunsAntes{0};
static std::atomic<bool> automatico{false};          // buffer ajustado sozinho pelo Oboe (LatencyTuner)
static std::unique_ptr<oboe::LatencyTuner> afinador;
// medidas do tempo de calculo do som em cada chamada (zeradas a cada leitura)
static std::atomic<long long> nsSoma{0}, nsMax{0}, nsJanela{0};
static std::atomic<int> chamadas{0};
// picos guardados ate alguem apertar "Zerar medidas"
static std::atomic<long long> picoNs{0};
static std::atomic<int> vozesAgora{0}, vozesNoPico{0}, vozesMax{0};
static std::atomic<long long> falhasBase{0};
// reverb: 0 desligado, 1 leve (nosso, custo fixo), 2 completo (o do FluidSynth, custo cresce com as vozes)
static std::atomic<int> modoReverb{1};
static ReverbLeve reverbLeve;
static std::atomic<float> wetLeve{0.5f};

// nucleos do processador: o tablet tem nucleos rapidos e nucleos economicos; o Android pode
// por a linha do som num economico em baixa frequencia. Aqui achamos os rapidos.
static int nNucleos = 0;
static cpu_set_t mascaraRapidos, mascaraTodos;
static std::string descRapidos;
static std::atomic<int> cpuAudio{-1};
static std::atomic<int> afinPedida{1}, afinFeita{0};    // 1 = so nucleos rapidos, 0 = qualquer um
static std::atomic<int> geracaoAfin{1}, geracaoFeita{0};

static long lerNumero(const char *caminho) {
    FILE *f = fopen(caminho, "r"); if (!f) return -1;
    long v = -1; if (fscanf(f, "%ld", &v) != 1) v = -1; fclose(f); return v;
}
static long freqMax(int c) { char p[96]; snprintf(p, sizeof p, "/sys/devices/system/cpu/cpu%d/cpufreq/cpuinfo_max_freq", c); return lerNumero(p); }
static long freqAgora(int c) { char p[96]; snprintf(p, sizeof p, "/sys/devices/system/cpu/cpu%d/cpufreq/scaling_cur_freq", c); return lerNumero(p); }

static void acharNucleos() {
    nNucleos = (int) sysconf(_SC_NPROCESSORS_CONF);
    if (nNucleos < 1) nNucleos = 1;
    CPU_ZERO(&mascaraRapidos); CPU_ZERO(&mascaraTodos);
    std::vector<long> fm(nNucleos);
    long menor = -1, maior = -1;
    for (int c = 0; c < nNucleos; c++) {
        fm[c] = freqMax(c); CPU_SET(c, &mascaraTodos);
        if (fm[c] > 0) { if (menor < 0 || fm[c] < menor) menor = fm[c]; if (fm[c] > maior) maior = fm[c]; }
    }
    descRapidos.clear();
    for (int c = 0; c < nNucleos; c++) {
        bool rapido = maior <= 0 || menor == maior || fm[c] > menor;
        if (rapido) { CPU_SET(c, &mascaraRapidos); if (!descRapidos.empty()) descRapidos += ","; descRapidos += std::to_string(c); }
    }
    char t[64]; snprintf(t, sizeof t, " (ate %.1f GHz; economicos ate %.1f GHz)", maior / 1e6, menor / 1e6);
    if (maior > 0) descRapidos += t;
}

static inline void semDenormais() {
#if defined(__aarch64__)
    uint64_t f; asm volatile("mrs %0, fpcr" : "=r"(f)); asm volatile("msr fpcr, %0" :: "r"(f | (1ull << 24)));
#elif defined(__arm__) && defined(__ARM_NEON)
    uint32_t f; asm volatile("vmrs %0, fpscr" : "=r"(f)); asm volatile("vmsr fpscr, %0" :: "r"(f | (1u << 24)));
#endif
}

static long long agoraNs() { timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1000000000LL + t.tv_nsec; }

static bool abrir();

class Retorno : public oboe::AudioStreamDataCallback, public oboe::AudioStreamErrorCallback {
public:
    oboe::DataCallbackResult onAudioReady(oboe::AudioStream *s, void *data, int32_t n) override {
        long long t0 = agoraNs();
        semDenormais();
        int g = geracaoAfin.load();
        if (g != geracaoFeita.load()) {
            geracaoFeita = g;
            sched_setaffinity(0, sizeof(cpu_set_t), afinPedida.load() ? &mascaraRapidos : &mascaraTodos);
        }
        cpuAudio = sched_getcpu();
        float *out = static_cast<float *>(data);
        if (sy) fluid_synth_write_float(sy, n, out, 0, 2, out, 1, 2);
        else std::memset(out, 0, sizeof(float) * n * 2);
        if (modoReverb.load() == 1) { reverbLeve.wet = wetLeve.load(); reverbLeve.processar(out, n); }
        long long dt = agoraNs() - t0;
        long long p = picoNs.load();
        if (dt > p && picoNs.compare_exchange_strong(p, dt)) vozesNoPico = vozesAgora.load();
        nsSoma += dt; chamadas++;
        nsJanela += (long long) n * 1000000000LL / (s->getSampleRate() > 0 ? s->getSampleRate() : 48000);
        long long m = nsMax.load();
        while (dt > m && !nsMax.compare_exchange_weak(m, dt)) {}
        if (automatico && afinador) afinador->tune();
        return oboe::DataCallbackResult::Continue;
    }
    // fone ligado/desligado, interface conectada: o Android fecha a saida; abrimos de novo
    void onErrorAfterClose(oboe::AudioStream *, oboe::Result r) override {
        LOG("saida fechada (%s), abrindo de novo", oboe::convertToText(r));
        std::thread([] { std::this_thread::sleep_for(std::chrono::milliseconds(200)); abrir(); reaberturas++; }).detach();
    }
};
static Retorno retorno;

static bool abrir() {
    std::lock_guard<std::mutex> g(mStream);
    if (stream) {
        auto x = stream->getXRunCount();
        if (x) xrunsAntes += x.value();
        stream->close();
        stream.reset();
    }
    oboe::AudioStreamBuilder b;
    b.setDirection(oboe::Direction::Output)
        ->setPerformanceMode(oboe::PerformanceMode::LowLatency)
        ->setSharingMode(oboe::SharingMode::Exclusive)
        ->setFormat(oboe::AudioFormat::Float)
        ->setChannelCount(oboe::ChannelCount::Stereo)
        ->setUsage(oboe::Usage::Game)
        ->setDataCallback(&retorno)
        ->setErrorCallback(&retorno);
    if (taxa > 0) b.setSampleRate(taxa)->setSampleRateConversionQuality(oboe::SampleRateConversionQuality::Medium);
    oboe::Result r = b.openStream(stream);
    if (r != oboe::Result::OK) { LOG("nao abriu a saida: %s", oboe::convertToText(r)); stream.reset(); return false; }
    if (taxa == 0) { taxa = stream->getSampleRate(); reverbLeve.preparar(taxa); }
    stream->setBufferSizeInFrames(stream->getFramesPerBurst() * bursts.load());
    stream->setPerformanceHintEnabled(true);      // pede ao Android para dar CPU de sobra a linha do som
    geracaoAfin++;                                // linha do som nova: aplicar a escolha de nucleos de novo
    afinador = std::make_unique<oboe::LatencyTuner>(*stream, stream->getFramesPerBurst() * 16);
    stream->requestStart();
    return true;
}

extern "C" {

JNIEXPORT jstring JNICALL Java_br_gezielpf_synthtablet_Motor_iniciar(JNIEnv *env, jclass) {
    if (!sy) {
        acharNucleos();
        if (!abrir()) return env->NewStringUTF("erro: a saida de som nao abriu");
        st = new_fluid_settings();
        fluid_settings_setnum(st, "synth.sample-rate", (double) taxa);
        fluid_settings_setint(st, "synth.polyphony", 256);
        fluid_settings_setint(st, "synth.midi-channels", 32);
        fluid_settings_setnum(st, "synth.gain", 0.6);
        fluid_settings_setint(st, "synth.reverb.active", 0);
        fluid_settings_setint(st, "synth.chorus.active", 0);
        fluid_settings_setint(st, "synth.dynamic-sample-loading", 0);
        fluid_settings_setint(st, "synth.cpu-cores", 1);
        fluid_settings_setint(st, "synth.lock-memory", 1);
        sy = new_fluid_synth(st);
    }
    return env->NewStringUTF("ok");
}

JNIEXPORT jint JNICALL Java_br_gezielpf_synthtablet_Motor_carregar(JNIEnv *env, jclass, jstring caminho) {
    if (!sy) return -1;
    const char *c = env->GetStringUTFChars(caminho, nullptr);
    int id = fluid_synth_sfload(sy, c, 0);
    env->ReleaseStringUTFChars(caminho, c);
    return id;
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_descarregar(JNIEnv *, jclass, jint id) {
    if (sy && id >= 0) fluid_synth_sfunload(sy, id, 1);
}

// "banco|programa|nome" de cada timbre do arquivo
JNIEXPORT jobjectArray JNICALL Java_br_gezielpf_synthtablet_Motor_timbres(JNIEnv *env, jclass, jint id) {
    jclass cs = env->FindClass("java/lang/String");
    fluid_sfont_t *sf = sy ? fluid_synth_get_sfont_by_id(sy, id) : nullptr;
    if (!sf) return env->NewObjectArray(0, cs, nullptr);
    std::string tudo; int n = 0;
    fluid_sfont_iteration_start(sf);
    fluid_preset_t *p;
    while ((p = fluid_sfont_iteration_next(sf)) != nullptr) {
        tudo += std::to_string(fluid_preset_get_banknum(p)) + "|" + std::to_string(fluid_preset_get_num(p)) + "|" +
                (fluid_preset_get_name(p) ? fluid_preset_get_name(p) : "") + "\n";
        n++;
    }
    jobjectArray out = env->NewObjectArray(n, cs, nullptr);
    size_t ini = 0; int k = 0;
    while (k < n) {
        size_t fim = tudo.find('\n', ini);
        std::string linha = tudo.substr(ini, fim - ini);
        // nomes de SF2 podem ter bytes que nao sao UTF-8 valido: troca por '?'
        for (auto &ch : linha) if ((unsigned char) ch >= 0x80) ch = '?';
        jstring js = env->NewStringUTF(linha.c_str());
        env->SetObjectArrayElement(out, k++, js);
        env->DeleteLocalRef(js);
        ini = fim + 1;
    }
    return out;
}

JNIEXPORT jint JNICALL Java_br_gezielpf_synthtablet_Motor_programa(JNIEnv *, jclass, jint ch, jint id, jint banco, jint prog) {
    return sy ? fluid_synth_program_select(sy, ch, id, banco, prog) : -1;
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_nota(JNIEnv *, jclass, jint ch, jint k, jint v) {
    if (!sy) return;
    if (v > 0) fluid_synth_noteon(sy, ch, k, v); else fluid_synth_noteoff(sy, ch, k);
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_cc(JNIEnv *, jclass, jint ch, jint n, jint v) {
    if (sy) fluid_synth_cc(sy, ch, n, v);
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_pitch(JNIEnv *, jclass, jint ch, jint v) {
    if (sy) fluid_synth_pitch_bend(sy, ch, v);
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_ganho(JNIEnv *, jclass, jfloat g) {
    if (sy) fluid_synth_set_gain(sy, g);
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_silencio(JNIEnv *, jclass) {
    if (sy) for (int c = 0; c < 32; c++) fluid_synth_all_sounds_off(sy, c);
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_reverb(JNIEnv *, jclass, jint modo) {
    modoReverb = modo;
    if (sy) fluid_synth_reverb_on(sy, -1, modo == 2 ? 1 : 0);
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_reverbQuantidade(JNIEnv *, jclass, jfloat q) {
    wetLeve = q;
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_automatico(JNIEnv *, jclass, jboolean on) {
    // ao ligar, o ajuste recomeca do menor buffer (ele so sabe aumentar)
    if (on) {
        std::lock_guard<std::mutex> g(mStream);
        if (stream) stream->setBufferSizeInFrames(stream->getFramesPerBurst() * 2);
        if (afinador) afinador->requestReset();
    }
    automatico = on;
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_nucleosRapidos(JNIEnv *, jclass, jboolean on) {
    afinPedida = on ? 1 : 0; geracaoAfin++;
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_qualidade(JNIEnv *, jclass, jint metodo) {
    if (sy) fluid_synth_set_interp_method(sy, -1, metodo);
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_polifonia(JNIEnv *, jclass, jint n) {
    if (sy) fluid_synth_set_polyphony(sy, n);
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_zerar(JNIEnv *, jclass) {
    std::lock_guard<std::mutex> g(mStream);
    auto x = stream ? stream->getXRunCount() : oboe::ResultWithValue<int32_t>(0);
    falhasBase = (long long) (x ? x.value() : 0) + xrunsAntes.load();
    picoNs = 0; vozesNoPico = 0; vozesMax = 0;
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_buffer(JNIEnv *, jclass, jint b) {
    automatico = false;
    bursts = b < 1 ? 1 : (b > 16 ? 16 : b);
    std::lock_guard<std::mutex> g(mStream);
    if (stream) stream->setBufferSizeInFrames(stream->getFramesPerBurst() * bursts.load());
}

JNIEXPORT jstring JNICALL Java_br_gezielpf_synthtablet_Motor_info(JNIEnv *env, jclass) {
    std::lock_guard<std::mutex> g(mStream);
    char s[900];
    if (!stream) return env->NewStringUTF("saida de som fechada");
    auto x = stream->getXRunCount();
    auto lat = stream->calculateLatencyMillis();
    int burst = stream->getFramesPerBurst(), buf = stream->getBufferSizeInFrames();
    long long soma = nsSoma.exchange(0), mx = nsMax.exchange(0), jan = nsJanela.exchange(0);
    int ch = chamadas.exchange(0);
    int v = sy ? fluid_synth_get_active_voice_count(sy) : 0;
    vozesAgora = v;
    if (v > vozesMax) vozesMax = v;
    long long falhas = (long long) (x ? x.value() : 0) + xrunsAntes.load();
    double rajadaNs = burst > 0 ? 1e9 * burst / stream->getSampleRate() : 1;
    double carga = jan > 0 ? 100.0 * soma / jan : 0;           // % do tempo de som gasto calculando
    double pior = burst > 0 ? 100.0 * mx / (1e9 * burst / stream->getSampleRate()) : 0;   // pior chamada, % de uma rajada
    int ca = cpuAudio.load();
    long fa = ca >= 0 ? freqAgora(ca) : -1, fx = ca >= 0 ? freqMax(ca) : -1;
    char nuc[200];
    snprintf(nuc, sizeof nuc, "nucleo %d a %.2f GHz (max %.2f) · rapidos: %s · dica de desempenho %s",
             ca, fa / 1e6, fx / 1e6, descRapidos.c_str(), stream->isPerformanceHintEnabled() ? "pedida" : "nao");
    snprintf(s, sizeof s, "%d Hz|%d|%d|%.1f|%s|%s|%s|%lld|%d|%d|%.0f|%.0f|%.2f|%d|%.0f|%.2f|%d|%d|%lld|%.2f|%s",
             stream->getSampleRate(), burst, buf, lat ? lat.value() : -1.0,
             stream->getAudioApi() == oboe::AudioApi::AAudio ? "AAudio" : "OpenSL ES",
             stream->getPerformanceMode() == oboe::PerformanceMode::LowLatency ? "baixo atraso" : "comum",
             stream->getSharingMode() == oboe::SharingMode::Exclusive ? "exclusivo" : "compartilhado",
             falhas, reaberturas.load(), v, carga, pior, mx / 1e6, automatico ? 1 : 0,
             100.0 * picoNs.load() / rajadaNs, picoNs.load() / 1e6, vozesNoPico.load(), vozesMax.load(),
             falhas - falhasBase.load(), rajadaNs / 1e6, nuc);
    return env->NewStringUTF(s);
}

}
