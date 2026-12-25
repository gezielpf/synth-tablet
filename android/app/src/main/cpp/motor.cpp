// Motor de som nativo do Synth Tablet: FluidSynth (o mesmo motor do notebook) tocando pelo
// Oboe, o caminho de audio de baixo atraso do Android, numa linha de prioridade de tempo real.
// Tambem cuida das notas do teclado (familias ligadas, divisao, pedal), sem passar pela tela:
// assim o atraso nao depende do painel.
#include <jni.h>
#include <oboe/Oboe.h>
#include <fluidsynth.h>
#include <android/log.h>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>
#include <sched.h>
#include <time.h>
#include <unistd.h>
#include "reverb_leve.h"

#define LOG(...) __android_log_print(ANDROID_LOG_INFO, "SynthMotor", __VA_ARGS__)

extern "C" {
fluid_sfont_t *fluid_synth_sfload_fora(fluid_synth_t *synth, const char *filename);
int fluid_synth_sfload_entrar(fluid_synth_t *synth, fluid_sfont_t *sfont);
}

static const int NP = 16;              // familias (canais 0-15)
static const int CH_FUNDO = 16, CH_BATERIA = 17;

static fluid_settings_t *st = nullptr;
static fluid_synth_t *sy = nullptr;
static std::shared_ptr<oboe::AudioStream> stream;
static std::mutex mStream;
static int taxa = 0;
static std::atomic<int> bursts{2};
static std::atomic<int> reaberturas{0};
static std::atomic<long long> xrunsAntes{0};
static std::atomic<bool> automatico{true};
static std::unique_ptr<oboe::LatencyTuner> afinador;

// ------------------------------------------------------------ medidas
static std::atomic<long long> nsSoma{0}, nsMax{0}, nsJanela{0};
static std::atomic<long long> picoNs{0};
static std::atomic<int> vozesAgora{0}, vozesNoPico{0}, vozesMax{0};
static std::atomic<long long> falhasBase{0};
static long long agoraNs() { timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1000000000LL + t.tv_nsec; }

// ------------------------------------------------------------ nucleos rapidos
static int nNucleos = 0;
static cpu_set_t mascaraRapidos, mascaraTodos;
static std::string descRapidos;
static std::atomic<int> cpuAudio{-1};
static std::atomic<int> afinPedida{1};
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
    char t[64]; snprintf(t, sizeof t, " (ate %.1f GHz)", maior / 1e6);
    if (maior > 0) descRapidos += t;
}

static inline void semDenormais() {
#if defined(__aarch64__)
    uint64_t f; asm volatile("mrs %0, fpcr" : "=r"(f)); asm volatile("msr fpcr, %0" :: "r"(f | (1ull << 24)));
#elif defined(__arm__) && defined(__ARM_NEON)
    uint32_t f; asm volatile("vmrs %0, fpscr" : "=r"(f)); asm volatile("vmsr fpscr, %0" :: "r"(f | (1u << 24)));
#endif
}

// ------------------------------------------------------------ cadeia de saida
// reverb: 0 desligado, 1 leve (custo fixo), 2 completo (o do FluidSynth)
static std::atomic<int> modoReverb{2};
static std::atomic<int> reverbValor{20};
static ReverbLeve reverbLeve;
static std::atomic<float> wetLeve{0.15f};

// equalizador de 3 bandas (graves 200 Hz, medios 1 kHz, agudos 4 kHz), coeficientes trocados
// pela tela com um contador de versao (o som nunca espera a tela)
struct Coefs { float b[3][5]; bool plano; };
static Coefs eqNovo{};
static std::atomic<uint32_t> eqVersao{0};
static float eqDb[3] = {0, 0, 0};
struct Biquad { float b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0, z1[2] = {0, 0}, z2[2] = {0, 0}; };
static Biquad eqF[3];
static bool eqPlano = true;
static uint32_t eqVistaVersao = 0;

static void calcularEq() {
    Coefs c{};
    const double fs = taxa > 0 ? taxa : 48000;
    const double freq[3] = {200, 1000, 4000};
    c.plano = true;
    for (int i = 0; i < 3; i++) {
        double A = std::pow(10.0, eqDb[i] / 40.0), w = 2 * M_PI * freq[i] / fs, cw = std::cos(w), sw = std::sin(w);
        double b0, b1, b2, a0, a1, a2;
        if (std::fabs(eqDb[i]) > 0.05) c.plano = false;
        if (i == 1) {                                     // medios: pico, Q 0.8
            double alfa = sw / (2 * 0.8);
            b0 = 1 + alfa * A; b1 = -2 * cw; b2 = 1 - alfa * A; a0 = 1 + alfa / A; a1 = -2 * cw; a2 = 1 - alfa / A;
        } else {                                          // graves e agudos: prateleira, S = 1
            double alfa = sw / 2 * std::sqrt(2.0), raiz = 2 * std::sqrt(A) * alfa;
            if (i == 0) {
                b0 = A * ((A + 1) - (A - 1) * cw + raiz); b1 = 2 * A * ((A - 1) - (A + 1) * cw); b2 = A * ((A + 1) - (A - 1) * cw - raiz);
                a0 = (A + 1) + (A - 1) * cw + raiz; a1 = -2 * ((A - 1) + (A + 1) * cw); a2 = (A + 1) + (A - 1) * cw - raiz;
            } else {
                b0 = A * ((A + 1) + (A - 1) * cw + raiz); b1 = -2 * A * ((A - 1) + (A + 1) * cw); b2 = A * ((A + 1) + (A - 1) * cw - raiz);
                a0 = (A + 1) - (A - 1) * cw + raiz; a1 = 2 * ((A - 1) - (A + 1) * cw); a2 = (A + 1) - (A - 1) * cw - raiz;
            }
        }
        c.b[i][0] = b0 / a0; c.b[i][1] = b1 / a0; c.b[i][2] = b2 / a0; c.b[i][3] = a1 / a0; c.b[i][4] = a2 / a0;
    }
    eqVersao.fetch_add(1);              // impar: escrevendo
    eqNovo = c;
    eqVersao.fetch_add(1);              // par: pronto
}

static void pegarEq() {
    uint32_t v1 = eqVersao.load();
    if (v1 == eqVistaVersao || (v1 & 1)) return;
    Coefs c = eqNovo;
    if (eqVersao.load() != v1) return;  // mudou no meio: pega na proxima vez
    eqVistaVersao = v1;
    for (int i = 0; i < 3; i++) { eqF[i].b0 = c.b[i][0]; eqF[i].b1 = c.b[i][1]; eqF[i].b2 = c.b[i][2]; eqF[i].a1 = c.b[i][3]; eqF[i].a2 = c.b[i][4]; }
    if (c.plano && !eqPlano) for (auto &f : eqF) { f.z1[0] = f.z1[1] = f.z2[0] = f.z2[1] = 0; }
    eqPlano = c.plano;
}

// volume geral (rampa por bloco) e limitador com 64 amostras de antecedencia
static std::atomic<float> ganhoGeral{0.99f};
static float ganhoAtual = 0.99f;
static const int LA = 64;
static const float LIMITE = 0.89f;      // -1 dB
static float atrasoL[LA], atrasoR[LA];
static int posAtraso = 0;
static float filaV[LA + 2]; static long long filaI[LA + 2]; static int filaIni = 0, filaFim = 0;  // minimo da janela
static long long nAmostra = 0;
static float gLim = 1.f, subida = 0.f, descida = 0.f;

static inline void limitar(float *io, int n) {
    for (int s = 0; s < n; s++) {
        float l = io[2 * s], r = io[2 * s + 1];
        float pico = std::fmax(std::fabs(l), std::fabs(r));
        float preciso = pico > LIMITE ? LIMITE / pico : 1.f;
        // fila monotona: o menor ganho preciso nas proximas LA amostras
        while (filaFim != filaIni && filaV[(filaFim + LA + 1) % (LA + 2)] >= preciso) filaFim = (filaFim + LA + 1) % (LA + 2);
        filaV[filaFim] = preciso; filaI[filaFim] = nAmostra; filaFim = (filaFim + 1) % (LA + 2);
        while (filaI[filaIni] <= nAmostra - LA - 1) filaIni = (filaIni + 1) % (LA + 2);
        float alvo = filaV[filaIni];
        gLim += (alvo - gLim) * (alvo < gLim ? descida : subida);
        float sl = atrasoL[posAtraso], sr = atrasoR[posAtraso];
        atrasoL[posAtraso] = l; atrasoR[posAtraso] = r;
        posAtraso = (posAtraso + 1) % LA;
        nAmostra++;
        sl *= gLim; sr *= gLim;
        io[2 * s] = sl > 1.f ? 1.f : (sl < -1.f ? -1.f : sl);
        io[2 * s + 1] = sr > 1.f ? 1.f : (sr < -1.f ? -1.f : sr);
    }
}

// metronomo: clique gerado aqui mesmo, na batida exata
static std::atomic<bool> metroOn{false};
static std::atomic<float> metroBpm{120.f};
static double metroFalta = 0;           // amostras ate a proxima batida
static int metroBatida = 0, metroPos = -1;
static float metroFreq = 1760, metroAmp = 0.5f;

static inline void metronomo(float *io, int n) {
    if (!metroOn.load()) { metroFalta = 0; metroBatida = 0; metroPos = -1; return; }
    const int dur = taxa * 6 / 100;
    double passo = taxa * 60.0 / std::fmax(20.f, metroBpm.load());
    for (int s = 0; s < n; s++) {
        if (metroFalta <= 0) {
            bool forte = metroBatida % 4 == 0;
            metroFreq = forte ? 1760 : 1175; metroAmp = forte ? 0.5f : 0.32f;
            metroPos = 0; metroBatida++; metroFalta += passo;
        }
        metroFalta -= 1;
        if (metroPos >= 0) {
            float t = (float) metroPos / taxa;
            float env = std::exp(-t * 70.f) * (metroPos < 96 ? metroPos / 96.f : 1.f);
            float v = std::sin(2.f * (float) M_PI * metroFreq * t) * env * metroAmp;
            io[2 * s] += v; io[2 * s + 1] += v;
            if (++metroPos >= dur) metroPos = -1;
        }
    }
}

// ------------------------------------------------------------ gravacao
// O som que sai (sem o clique do metronomo) vai para uma fila; outra linha escreve o WAV.
static const int FILA_GRAV = 48000 * 2 * 20;          // 20 s de folga
static std::vector<float> filaGrav(FILA_GRAV);
static std::atomic<long long> gravEscrito{0}, gravLido{0};
static std::atomic<bool> gravando{false};
static std::atomic<long long> gravPerdido{0};
static std::thread linhaGrav;
static int fdGrav = -1;
static long long bytesGrav = 0;

static inline void gravar(const float *io, int n) {
    if (!gravando.load(std::memory_order_relaxed)) return;
    long long w = gravEscrito.load(std::memory_order_relaxed), r = gravLido.load(std::memory_order_acquire);
    if (w - r + 2 * n > FILA_GRAV) { gravPerdido += n; return; }
    for (int i = 0; i < 2 * n; i++) filaGrav[(w + i) % FILA_GRAV] = io[i];
    gravEscrito.store(w + 2 * n, std::memory_order_release);
}

static void cabecalhoWav(int fd, long long dados) {
    unsigned char h[44];
    auto u32 = [&](int o, uint32_t v) { h[o] = v; h[o + 1] = v >> 8; h[o + 2] = v >> 16; h[o + 3] = v >> 24; };
    auto u16 = [&](int o, uint16_t v) { h[o] = v; h[o + 1] = v >> 8; };
    std::memcpy(h, "RIFF", 4); u32(4, (uint32_t) (36 + dados)); std::memcpy(h + 8, "WAVEfmt ", 8);
    u32(16, 16); u16(20, 1); u16(22, 2); u32(24, taxa); u32(28, taxa * 4); u16(32, 4); u16(34, 16);
    std::memcpy(h + 36, "data", 4); u32(40, (uint32_t) dados);
    pwrite(fd, h, 44, 0);
}

static void escritor() {
    std::vector<int16_t> pcm(8192);
    while (true) {
        long long w = gravEscrito.load(std::memory_order_acquire), r = gravLido.load();
        if (w == r) {
            if (!gravando.load()) break;
            std::this_thread::sleep_for(std::chrono::milliseconds(20));
            continue;
        }
        long long n = std::min<long long>(w - r, (long long) pcm.size());
        for (long long i = 0; i < n; i++) {
            float v = filaGrav[(r + i) % FILA_GRAV];
            v = v > 1.f ? 1.f : (v < -1.f ? -1.f : v);
            pcm[i] = (int16_t) std::lrintf(v * 32767.f);
        }
        ssize_t ok = write(fdGrav, pcm.data(), n * 2);
        if (ok > 0) bytesGrav += ok;
        gravLido.store(r + n, std::memory_order_release);
    }
    cabecalhoWav(fdGrav, bytesGrav);
    fsync(fdGrav);
    close(fdGrav);
    fdGrav = -1;
}

// ------------------------------------------------------------ saida (Oboe)
// Caminhos de saida: 0 exclusivo (menor atraso), 1 compartilhado, 2 compativel (OpenSL ES).
// modoSaida: -1 automatico (comeca no melhor e desce se o celular nao consumir o som).
static std::atomic<int> modoSaida{-1};
static std::atomic<int> caminho{0}, caminhoInicial{0};
static std::atomic<long long> chamadasTotal{0};
static std::atomic<bool> abrindo{false};
// bip de teste: um tom curto gerado aqui, sem passar pelos sons
static std::atomic<int> bipFalta{0};
static float bipFase = 0;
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
        pegarEq();
        if (!eqPlano)
            for (auto &f : eqF)
                for (int s2 = 0; s2 < n; s2++)
                    for (int c = 0; c < 2; c++) {
                        float x = out[2 * s2 + c];
                        float y = f.b0 * x + f.z1[c];
                        f.z1[c] = f.b1 * x - f.a1 * y + f.z2[c];
                        f.z2[c] = f.b2 * x - f.a2 * y;
                        out[2 * s2 + c] = y;
                    }
        float alvo = ganhoGeral.load(), g0 = ganhoAtual, dg = (alvo - g0) / n;
        for (int s2 = 0; s2 < n; s2++) { float gg = g0 + dg * (s2 + 1); out[2 * s2] *= gg; out[2 * s2 + 1] *= gg; }
        ganhoAtual = alvo;
        limitar(out, n);
        gravar(out, n);
        metronomo(out, n);
        int bf = bipFalta.load();
        if (bf > 0) {
            for (int s2 = 0; s2 < n && bf > 0; s2++, bf--) {
                float v = std::sin(bipFase) * 0.35f * std::fmin(1.f, bf / 2000.f);
                bipFase += 2.f * (float) M_PI * 880.f / (taxa > 0 ? taxa : 48000);
                if (bipFase > 6.2832f) bipFase -= 6.2832f;
                out[2 * s2] += v; out[2 * s2 + 1] += v;
            }
            bipFalta = bf;
        }
        chamadasTotal++;
        long long dt = agoraNs() - t0;
        nsSoma += dt;
        nsJanela += (long long) n * 1000000000LL / (s->getSampleRate() > 0 ? s->getSampleRate() : 48000);
        long long m = nsMax.load();
        while (dt > m && !nsMax.compare_exchange_weak(m, dt)) {}
        long long p = picoNs.load();
        if (dt > p && picoNs.compare_exchange_strong(p, dt)) vozesNoPico = vozesAgora.load();
        if (automatico && afinador) afinador->tune();
        return oboe::DataCallbackResult::Continue;
    }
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
    int cam = modoSaida.load() >= 0 ? modoSaida.load() : caminho.load();
    oboe::AudioStreamBuilder b;
    b.setDirection(oboe::Direction::Output)
        ->setPerformanceMode(oboe::PerformanceMode::LowLatency)
        ->setSharingMode(cam == 0 ? oboe::SharingMode::Exclusive : oboe::SharingMode::Shared)
        ->setAudioApi(cam == 2 ? oboe::AudioApi::OpenSLES : oboe::AudioApi::Unspecified)
        ->setFormat(oboe::AudioFormat::Float)
        ->setChannelCount(oboe::ChannelCount::Stereo)
        ->setUsage(oboe::Usage::Game)
        ->setDataCallback(&retorno)
        ->setErrorCallback(&retorno);
    if (taxa > 0) b.setSampleRate(taxa)->setSampleRateConversionQuality(oboe::SampleRateConversionQuality::Medium);
    oboe::Result r = b.openStream(stream);
    if (r != oboe::Result::OK && cam < 2) {      // nao abriu: tenta o caminho mais compativel
        LOG("nao abriu a saida (caminho %d): %s", cam, oboe::convertToText(r));
        stream.reset();
        b.setSharingMode(oboe::SharingMode::Shared)->setAudioApi(oboe::AudioApi::OpenSLES);
        r = b.openStream(stream);
        if (r == oboe::Result::OK && modoSaida.load() < 0) caminho = 2;
    }
    if (r != oboe::Result::OK) { LOG("nao abriu a saida: %s", oboe::convertToText(r)); stream.reset(); return false; }
    if (taxa == 0) {
        taxa = stream->getSampleRate();
        reverbLeve.preparar(taxa);
        subida = 1.f - std::exp(-1.f / (0.25f * taxa));
        descida = 1.f - std::exp(-4.f / LA);
        calcularEq();
    }
    stream->setBufferSizeInFrames(stream->getFramesPerBurst() * (automatico ? 2 : bursts.load()));
    stream->setPerformanceHintEnabled(true);
    geracaoAfin++;
    afinador = std::make_unique<oboe::LatencyTuner>(*stream, stream->getFramesPerBurst() * 16);
    stream->requestStart();
    return true;
}

// ------------------------------------------------------------ arquivos de som
// Os arquivos escolhidos no Android chegam como "fd:<numero>|<chave>": abrimos uma copia do
// descritor (quem chamou fecha o original). A chave deixa o nome unico para o cache do FluidSynth.
static void *abrirArq(const char *nome) {
    if (std::strncmp(nome, "fd:", 3) == 0) {
        int fd = std::atoi(nome + 3);
        int d = dup(fd);
        if (d < 0) return nullptr;
        lseek(d, 0, SEEK_SET);
        FILE *f = fdopen(d, "rb");
        if (!f) close(d);
        return f;
    }
    return fopen(nome, "rb");
}
static int lerArq(void *buf, fluid_long_long_t n, void *h) {
    return fread(buf, 1, (size_t) n, (FILE *) h) == (size_t) n ? FLUID_OK : FLUID_FAILED;
}
static int irArq(void *h, fluid_long_long_t pos, int origem) { return fseeko((FILE *) h, (off_t) pos, origem) == 0 ? FLUID_OK : FLUID_FAILED; }
static fluid_long_long_t ondeArq(void *h) { return (fluid_long_long_t) ftello((FILE *) h); }
static int fecharArq(void *h) { return fclose((FILE *) h) == 0 ? FLUID_OK : FLUID_FAILED; }

// ------------------------------------------------------------ notas do teclado
static std::mutex mRota;
static bool parteOn[NP];
static int maoDe[NP];                   // 0 direita, 1 esquerda, 2 ambas
static bool divisao = false;
static int ponto = 60;
static int pedalModo = 0;               // 0 substitui a nota anterior, 1 soma
// dois teclados: 0 = principal (Launchkey, ou o primeiro conectado, ou o da tela), 1 = qualquer outro
static const int NT = 2;
static int tecDe[NP];                   // 0 so o teclado 1, 1 so o teclado 2, 2 os dois
static uint32_t soando[NT][128];        // tecla apertada -> canais onde tocou
static bool apertada[NT][128];
static uint32_t presa[NT][128];         // soltas mas seguras pelo pedal (modo substituir)
static bool pedal[NT] = {false, false};
static int volPend[NP];
static bool esperandoPonto = false;

static uint32_t doTeclado(int kb) {
    uint32_t m = 0;
    for (int i = 0; i < NP; i++) if (tecDe[i] == kb || tecDe[i] == 2) m |= 1u << i;
    return m;
}

static uint32_t canaisPara(int k, int kb) {
    uint32_t todas = 0, lado = 0;
    int qual = k < ponto ? 1 : 0;
    for (int i = 0; i < NP; i++) {
        if (!parteOn[i] || !(tecDe[i] == kb || tecDe[i] == 2)) continue;
        todas |= 1u << i;
        if (maoDe[i] == qual || maoDe[i] == 2) lado |= 1u << i;
    }
    return divisao && lado ? lado : todas;
}

static void notaOff(uint32_t chans, int k) {
    for (int c = 0; c < NP; c++) if (chans & (1u << c)) fluid_synth_noteoff(sy, c, k);
}

// devolve 1000 + tecla quando a tecla virou o ponto de divisao
static int teclaOn(int k, int v, int kb) {
    if (esperandoPonto) { esperandoPonto = false; ponto = k; return 1000 + k; }
    if (apertada[kb][k]) notaOff(soando[kb][k], k);
    if (presa[kb][k]) { notaOff(presa[kb][k], k); presa[kb][k] = 0; }
    uint32_t chans = canaisPara(k, kb);
    for (int c = 0; c < NP; c++) {
        if (!(chans & (1u << c))) continue;
        if (volPend[c] >= 0) { fluid_synth_cc(sy, c, 7, volPend[c]); volPend[c] = -1; }
        fluid_synth_noteon(sy, c, k, v);
    }
    soando[kb][k] = chans; apertada[kb][k] = true;
    return -1;
}

static void teclaOff(int k, int kb) {
    if (!apertada[kb][k]) return;
    apertada[kb][k] = false;
    uint32_t chans = soando[kb][k];
    soando[kb][k] = 0;
    if (pedal[kb] && pedalModo == 0) { presa[kb][k] |= chans; return; }
    notaOff(chans, k);                  // no modo somar o FluidSynth segura com o pedal
}

static void soltarPresas(int kb) {
    for (int k = 0; k < 128; k++) {
        if (!presa[kb][k]) continue;
        uint32_t c = presa[kb][k];
        presa[kb][k] = 0;
        if (apertada[kb][k]) c &= ~soando[kb][k];
        notaOff(c, k);
    }
}

static void setPedal(bool on, int kb) {
    if (pedal[kb] && !on && pedalModo == 0) soltarPresas(kb);
    if (pedalModo == 1) { uint32_t m = doTeclado(kb); for (int c = 0; c < NP; c++) if (m & (1u << c)) fluid_synth_cc(sy, c, 64, on ? 127 : 0); }
    pedal[kb] = on;
}

extern "C" {

// vigia: se o celular nao pedir som por 1,2 s, desce para um caminho mais compativel
static void vigiar() {
    long long ant = -1; int parado = 0;
    while (true) {
        std::this_thread::sleep_for(std::chrono::milliseconds(300));
        long long c = chamadasTotal.load();
        if (c == ant && !abrindo.load()) parado++; else parado = 0;
        ant = c;
        if (parado >= 4 && modoSaida.load() < 0 && caminho.load() < 2) {
            caminho++;
            LOG("sem chamadas de som: trocando para o caminho %d", caminho.load());
            abrindo = true; abrir(); reaberturas++; abrindo = false;
            parado = 0;
        }
    }
}

// fabricantes com saida exclusiva que abre mas fica muda comecam no compartilhado
JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_preferirCompartilhado(JNIEnv *, jclass, jboolean on) {
    if (!sy) { caminho = on ? 1 : 0; caminhoInicial = caminho.load(); }
}

// escolha da tela: -1 automatico, 0 exclusivo, 1 compartilhado, 2 compativel
JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_saida(JNIEnv *, jclass, jint m) {
    if (m == modoSaida.load()) return;
    modoSaida = m;
    if (m < 0) caminho = caminhoInicial.load();
    if (!sy) return;
    std::thread([] { abrindo = true; abrir(); reaberturas++; abrindo = false; }).detach();
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_bip(JNIEnv *, jclass) {
    bipFalta = (taxa > 0 ? taxa : 48000) * 4 / 10;
}

JNIEXPORT jstring JNICALL Java_br_gezielpf_synthtablet_Motor_iniciar(JNIEnv *env, jclass) {
    if (!sy) {
        acharNucleos();
        for (int i = 0; i < NP; i++) { volPend[i] = -1; maoDe[i] = i == 6 ? 1 : 0; tecDe[i] = 2; }
        abrindo = true;
        bool ok = abrir();
        abrindo = false;
        if (!ok) return env->NewStringUTF("erro: a saida de som nao abriu");
        std::thread(vigiar).detach();
        st = new_fluid_settings();
        fluid_settings_setnum(st, "synth.sample-rate", (double) taxa);
        fluid_settings_setint(st, "synth.polyphony", 256);
        fluid_settings_setint(st, "synth.midi-channels", 32);
        fluid_settings_setnum(st, "synth.gain", 0.6);
        fluid_settings_setint(st, "synth.reverb.active", 1);
        fluid_settings_setint(st, "synth.chorus.active", 0);
        fluid_settings_setint(st, "synth.dynamic-sample-loading", 0);
        fluid_settings_setint(st, "synth.cpu-cores", 1);
        fluid_settings_setint(st, "synth.lock-memory", 0);
        fluid_synth_t *s = new_fluid_synth(st);
        fluid_sfloader_t *ld = new_fluid_defsfloader(st);
        fluid_sfloader_set_callbacks(ld, abrirArq, lerArq, irArq, ondeArq, fecharArq);
        fluid_synth_add_sfloader(s, ld);
        fluid_synth_set_channel_type(s, 9, CHANNEL_TYPE_MELODIC);
        fluid_synth_set_channel_type(s, CH_BATERIA, CHANNEL_TYPE_DRUM);
        for (int c = 0; c < 32; c++) fluid_synth_cc(s, c, 91, 20);
        sy = s;
    }
    char t[160];
    snprintf(t, sizeof t, "ok|%d", taxa);
    return env->NewStringUTF(t);
}

// carrega um arquivo inteiro na memoria; devolve o numero do SoundFont ou -1
JNIEXPORT jint JNICALL Java_br_gezielpf_synthtablet_Motor_carregarSf(JNIEnv *env, jclass, jstring nome) {
    if (!sy) return -1;
    const char *n = env->GetStringUTFChars(nome, nullptr);
    fluid_sfont_t *sf = fluid_synth_sfload_fora(sy, n);
    env->ReleaseStringUTFChars(nome, n);
    if (!sf) return -1;
    return fluid_synth_sfload_entrar(sy, sf);
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_descarregarSf(JNIEnv *, jclass, jint id) {
    if (sy && id >= 0) fluid_synth_sfunload(sy, id, 0);
}

JNIEXPORT jint JNICALL Java_br_gezielpf_synthtablet_Motor_programa(JNIEnv *, jclass, jint ch, jint sf, jint banco, jint prog) {
    if (!sy) return -1;
    if (sf < 0) { fluid_synth_all_notes_off(sy, ch); return fluid_synth_unset_program(sy, ch); }
    return fluid_synth_program_select(sy, ch, sf, banco, prog);
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_nota(JNIEnv *, jclass, jint ch, jint k, jint v) {
    if (!sy) return;
    if (v > 0) fluid_synth_noteon(sy, ch, k, v); else fluid_synth_noteoff(sy, ch, k);
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_cc(JNIEnv *, jclass, jint ch, jint n, jint v) {
    if (sy) fluid_synth_cc(sy, ch, n, v);
}

// volume de um canal (0-127); cancela um volume que esperava a proxima nota
JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_vol(JNIEnv *, jclass, jint ch, jint v) {
    if (!sy) return;
    { std::lock_guard<std::mutex> g(mRota); if (ch >= 0 && ch < NP) volPend[ch] = -1; }
    fluid_synth_cc(sy, ch, 7, v);
}

// volume que so entra na proxima nota desse canal (troca de memoria sem cortar o som)
JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_volPendente(JNIEnv *, jclass, jint ch, jint v) {
    std::lock_guard<std::mutex> g(mRota);
    if (ch >= 0 && ch < NP) volPend[ch] = v;
}

// parametros dos knobs: 0 Filtro, 1 Ressonancia, 2 Ataque, 3 Release, 4 Reverb, 5 Graves, 6 Medios, 7 Agudos
JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_param(JNIEnv *, jclass, jint qual, jint v) {
    if (!sy) return;
    switch (qual) {
        case 0: for (int c = 0; c < NP; c++) fluid_synth_set_gen(sy, c, GEN_FILTERFC, (v - 127) / 127.f * 7000.f); break;
        case 1: for (int c = 0; c < NP; c++) fluid_synth_set_gen(sy, c, GEN_FILTERQ, v / 127.f * 300.f); break;
        case 2: for (int c = 0; c < NP; c++) fluid_synth_set_gen(sy, c, GEN_VOLENVATTACK, v / 127.f * 12000.f); break;
        case 3: for (int c = 0; c < NP; c++) fluid_synth_set_gen(sy, c, GEN_VOLENVRELEASE, v / 127.f * 4800.f); break;
        case 4:
            reverbValor = v;
            wetLeve = v / 127.f;
            if (modoReverb.load() == 2) {
                fluid_synth_reverb_on(sy, -1, v > 0 ? 1 : 0);
                for (int c = 0; c < 18; c++) fluid_synth_cc(sy, c, 91, v);
            }
            break;
        case 5: case 6: case 7:
            eqDb[qual - 5] = (v - 64) / 64.f * 9.f;
            calcularEq();
            break;
    }
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_geral(JNIEnv *, jclass, jint v) {
    float f = v / 127.f;
    ganhoGeral = f * f * 1.6f;
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_metro(JNIEnv *, jclass, jboolean on, jfloat bpm) {
    metroBpm = bpm;
    metroOn = on;
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_silencio(JNIEnv *, jclass) {
    if (!sy) return;
    std::lock_guard<std::mutex> g(mRota);
    for (int c = 0; c < 32; c++) { fluid_synth_cc(sy, c, 64, 0); fluid_synth_all_sounds_off(sy, c); }
    std::memset(soando, 0, sizeof soando); std::memset(apertada, 0, sizeof apertada); std::memset(presa, 0, sizeof presa);
    pedal[0] = pedal[1] = false;
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_tudoOff(JNIEnv *, jclass, jint ch) {
    if (sy) fluid_synth_all_notes_off(sy, ch);
}

// estado das familias para o roteamento das teclas
JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_rota(JNIEnv *env, jclass, jintArray on, jintArray mao, jintArray tec,
                                                              jboolean div, jint pt, jint modo) {
    std::lock_guard<std::mutex> g(mRota);
    jint a[NP], b[NP], t[NP];
    env->GetIntArrayRegion(on, 0, NP, a);
    env->GetIntArrayRegion(mao, 0, NP, b);
    env->GetIntArrayRegion(tec, 0, NP, t);
    for (int i = 0; i < NP; i++) { parteOn[i] = a[i] != 0; maoDe[i] = b[i]; tecDe[i] = t[i] < 0 || t[i] > 2 ? 2 : t[i]; }
    divisao = div; ponto = pt;
    if (modo != pedalModo && sy) {
        for (int kb = 0; kb < NT; kb++) soltarPresas(kb);
        for (int c = 0; c < NP; c++) fluid_synth_cc(sy, c, 64, 0);
        pedalModo = modo;
        if (modo == 1) for (int kb = 0; kb < NT; kb++) if (pedal[kb]) { uint32_t m = doTeclado(kb); for (int c = 0; c < NP; c++) if (m & (1u << c)) fluid_synth_cc(sy, c, 64, 127); }
    }
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_esperarPonto(JNIEnv *, jclass, jboolean on) {
    std::lock_guard<std::mutex> g(mRota);
    esperandoPonto = on;
}

// mensagem da porta das teclas; devolve 1000 + tecla quando ela virou o ponto de divisao
JNIEXPORT jint JNICALL Java_br_gezielpf_synthtablet_Motor_teclas(JNIEnv *, jclass, jint stt, jint d1, jint d2, jint kbj) {
    if (!sy) return -1;
    int tipo = stt & 0xF0, kb = kbj == 1 ? 1 : 0;
    d1 &= 0x7F; d2 &= 0x7F;
    std::lock_guard<std::mutex> g(mRota);
    if (tipo == 0x90 && d2 > 0) return teclaOn(d1, d2, kb);
    if (tipo == 0x80 || tipo == 0x90) { teclaOff(d1, kb); return -1; }
    uint32_t m = doTeclado(kb);         // rodas e pedais so mexem nas familias deste teclado
    if (tipo == 0xB0) {
        if (d1 == 64) setPedal(d2 >= 64, kb);
        else if (d1 == 1 || d1 == 2 || d1 == 4 || d1 == 11 || d1 == 66 || d1 == 67)
            for (int c = 0; c < NP; c++) if (m & (1u << c)) fluid_synth_cc(sy, c, d1, d2);
        return -1;
    }
    if (tipo == 0xE0) { int v = (d2 << 7) | d1; for (int c = 0; c < NP; c++) if (m & (1u << c)) fluid_synth_pitch_bend(sy, c, v); }
    return -1;
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_polifonia(JNIEnv *, jclass, jint n) {
    if (sy) fluid_synth_set_polyphony(sy, n);
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_qualidade(JNIEnv *, jclass, jint metodo) {
    if (sy) fluid_synth_set_interp_method(sy, -1, metodo);
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_modoReverb(JNIEnv *, jclass, jint modo) {
    modoReverb = modo;
    if (!sy) return;
    int v = reverbValor.load();
    fluid_synth_reverb_on(sy, -1, modo == 2 && v > 0 ? 1 : 0);
    if (modo == 2) for (int c = 0; c < 18; c++) fluid_synth_cc(sy, c, 91, v);
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_nucleosRapidos(JNIEnv *, jclass, jboolean on) {
    afinPedida = on ? 1 : 0; geracaoAfin++;
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_automatico(JNIEnv *, jclass, jboolean on) {
    if (on) {
        std::lock_guard<std::mutex> g(mStream);
        if (stream) stream->setBufferSizeInFrames(stream->getFramesPerBurst() * 2);
        if (afinador) afinador->requestReset();
    }
    automatico = on;
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_buffer(JNIEnv *, jclass, jint b) {
    automatico = false;
    bursts = b < 1 ? 1 : (b > 16 ? 16 : b);
    std::lock_guard<std::mutex> g(mStream);
    if (stream) stream->setBufferSizeInFrames(stream->getFramesPerBurst() * bursts.load());
}

JNIEXPORT void JNICALL Java_br_gezielpf_synthtablet_Motor_zerar(JNIEnv *, jclass) {
    std::lock_guard<std::mutex> g(mStream);
    auto x = stream ? stream->getXRunCount() : oboe::ResultWithValue<int32_t>(0);
    falhasBase = (long long) (x ? x.value() : 0) + xrunsAntes.load();
    picoNs = 0; vozesNoPico = 0; vozesMax = 0;
}

// comeca a gravar no arquivo aberto pelo Android (o motor fica com uma copia do descritor)
JNIEXPORT jboolean JNICALL Java_br_gezielpf_synthtablet_Motor_gravarIniciar(JNIEnv *, jclass, jint fd) {
    if (gravando.load() || linhaGrav.joinable() || taxa <= 0) return false;
    fdGrav = dup(fd);
    if (fdGrav < 0) return false;
    bytesGrav = 0; gravPerdido = 0;
    cabecalhoWav(fdGrav, 0);
    lseek(fdGrav, 44, SEEK_SET);
    gravLido = gravEscrito.load();
    gravando = true;
    linhaGrav = std::thread(escritor);
    return true;
}

// para de gravar e fecha o arquivo; devolve os segundos gravados
JNIEXPORT jdouble JNICALL Java_br_gezielpf_synthtablet_Motor_gravarParar(JNIEnv *, jclass) {
    if (!linhaGrav.joinable()) return 0;
    gravando = false;
    linhaGrav.join();
    return taxa > 0 ? bytesGrav / 4.0 / taxa : 0;
}

// medidas para o painel, em JSON
JNIEXPORT jstring JNICALL Java_br_gezielpf_synthtablet_Motor_info(JNIEnv *env, jclass) {
    std::lock_guard<std::mutex> g(mStream);
    char s[900];
    if (!stream) return env->NewStringUTF("{\"fechada\":true}");
    auto x = stream->getXRunCount();
    auto lat = stream->calculateLatencyMillis();
    int burst = stream->getFramesPerBurst(), buf = stream->getBufferSizeInFrames(), sr = stream->getSampleRate();
    long long soma = nsSoma.exchange(0), mx = nsMax.exchange(0), jan = nsJanela.exchange(0);
    int v = sy ? fluid_synth_get_active_voice_count(sy) : 0;
    vozesAgora = v;
    if (v > vozesMax) vozesMax = v;
    long long falhas = (long long) (x ? x.value() : 0) + xrunsAntes.load();
    double rajadaNs = burst > 0 && sr > 0 ? 1e9 * burst / sr : 1;
    int ca = cpuAudio.load();
    snprintf(s, sizeof s,
             "{\"taxa\":%d,\"rajada\":%d,\"buffer\":%d,\"bufferMs\":%.1f,\"atraso\":%.1f,\"api\":\"%s\",\"baixo\":%s,\"exclusivo\":%s,"
             "\"falhas\":%lld,\"falhasDesde\":%lld,\"reaberturas\":%d,\"vozes\":%d,\"picoVozes\":%d,\"carga\":%.0f,\"pior\":%.0f,"
             "\"picoPior\":%.0f,\"picoMs\":%.2f,\"vozesNoPico\":%d,\"auto\":%s,\"nucleo\":%d,\"ghz\":%.2f,\"rapidos\":\"%s\",\"gravando\":%s,\"caminho\":%d,\"modoSaida\":%d,\"chamadas\":%lld,\"dispositivo\":%d}",
             sr, burst, buf, sr > 0 ? buf * 1000.0 / sr : 0, lat ? lat.value() : -1.0,
             stream->getAudioApi() == oboe::AudioApi::AAudio ? "AAudio" : "OpenSL ES",
             stream->getPerformanceMode() == oboe::PerformanceMode::LowLatency ? "true" : "false",
             stream->getSharingMode() == oboe::SharingMode::Exclusive ? "true" : "false",
             falhas, falhas - falhasBase.load(), reaberturas.load(), v, vozesMax.load(),
             jan > 0 ? 100.0 * soma / jan : 0, 100.0 * mx / rajadaNs, 100.0 * picoNs.load() / rajadaNs, picoNs.load() / 1e6,
             vozesNoPico.load(), automatico ? "true" : "false", ca, ca >= 0 ? freqAgora(ca) / 1e6 : 0, descRapidos.c_str(),
             gravando.load() ? "true" : "false", modoSaida.load() >= 0 ? modoSaida.load() : caminho.load(), modoSaida.load(),
             chamadasTotal.load(), stream->getDeviceId());
    return env->NewStringUTF(s);
}

}
