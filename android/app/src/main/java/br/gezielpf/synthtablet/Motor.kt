package br.gezielpf.synthtablet

/** Ponte para o motor nativo (FluidSynth + Oboe), em motor.cpp. */
object Motor {
    init { System.loadLibrary("synthmotor") }
    @JvmStatic external fun iniciar(): String
    @JvmStatic external fun carregar(caminho: String): Int
    @JvmStatic external fun descarregar(id: Int)
    @JvmStatic external fun timbres(id: Int): Array<String>
    @JvmStatic external fun programa(ch: Int, id: Int, banco: Int, prog: Int): Int
    @JvmStatic external fun nota(ch: Int, k: Int, v: Int)
    @JvmStatic external fun cc(ch: Int, n: Int, v: Int)
    @JvmStatic external fun pitch(ch: Int, v: Int)
    @JvmStatic external fun ganho(g: Float)
    @JvmStatic external fun silencio()
    @JvmStatic external fun buffer(rajadas: Int)
    @JvmStatic external fun info(): String
    @JvmStatic external fun reverb(modo: Int)
    @JvmStatic external fun reverbQuantidade(q: Float)
    @JvmStatic external fun zerar()
    @JvmStatic external fun nucleosRapidos(on: Boolean)
    @JvmStatic external fun qualidade(metodo: Int)
    @JvmStatic external fun polifonia(n: Int)
    @JvmStatic external fun automatico(on: Boolean)
}
