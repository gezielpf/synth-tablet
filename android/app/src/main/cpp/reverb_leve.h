// Reverb leve (algoritmo Freeverb, de dominio publico): custo fixo por amostra, nao cresce
// com o numero de vozes. Roda no som ja mixado, em vez de cada voz mandar som para o reverb.
#pragma once
#include <cmath>
#include <vector>

class ReverbLeve {
    struct Pente {
        std::vector<float> b; int i = 0; float guarda = 0;
        void tam(int n) { b.assign(n, 0.f); i = 0; guarda = 0; }
        inline float proc(float x, float fb, float d1, float d2) {
            float y = b[i];
            guarda = y * d2 + guarda * d1;
            if (std::fabs(guarda) < 1e-20f) guarda = 0;
            b[i] = x + guarda * fb;
            if (++i >= (int) b.size()) i = 0;
            return y;
        }
    };
    struct Passa {
        std::vector<float> b; int i = 0;
        void tam(int n) { b.assign(n, 0.f); i = 0; }
        inline float proc(float x) {
            float bo = b[i];
            if (std::fabs(bo) < 1e-20f) bo = 0;
            b[i] = x + bo * 0.5f;
            if (++i >= (int) b.size()) i = 0;
            return bo - x;
        }
    };
    Pente pL[8], pR[8];
    Passa aL[4], aR[4];
    float fb = 0.84f, d1 = 0.2f, d2 = 0.8f;
public:
    float wet = 0.5f;            // quantidade de reverb (0 a 1)
    void preparar(int taxa) {
        static const int pentes[8] = {1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617};
        static const int passas[4] = {556, 441, 341, 225};
        double k = taxa / 44100.0;
        for (int j = 0; j < 8; j++) { pL[j].tam((int) (pentes[j] * k)); pR[j].tam((int) ((pentes[j] + 23) * k)); }
        for (int j = 0; j < 4; j++) { aL[j].tam((int) (passas[j] * k)); aR[j].tam((int) ((passas[j] + 23) * k)); }
        sala(0.6f, 0.4f);
    }
    void sala(float tamanho, float abafar) { fb = tamanho * 0.28f + 0.7f; d1 = abafar * 0.4f; d2 = 1.f - d1; }
    // estereo intercalado (L R L R ...), processado no lugar: som seco + reverb
    void processar(float *io, int n) {
        float g = wet * 0.9f;
        for (int s = 0; s < n; s++) {
            float in = (io[2 * s] + io[2 * s + 1]) * 0.015f;
            float l = 0, r = 0;
            for (int j = 0; j < 8; j++) { l += pL[j].proc(in, fb, d1, d2); r += pR[j].proc(in, fb, d1, d2); }
            for (int j = 0; j < 4; j++) { l = aL[j].proc(l); r = aR[j].proc(r); }
            io[2 * s] += l * g;
            io[2 * s + 1] += r * g;
        }
    }
};
