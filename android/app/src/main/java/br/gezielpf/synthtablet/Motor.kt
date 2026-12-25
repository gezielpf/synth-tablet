package br.gezielpf.synthtablet

/** Ponte para o motor de som em C++ (motor.cpp). */
object Motor {
    init { System.loadLibrary("synthmotor") }

    @JvmStatic external fun iniciar(): String
    @JvmStatic external fun preferirCompartilhado(on: Boolean)
    @JvmStatic external fun saida(modo: Int)
    @JvmStatic external fun bip()
    @JvmStatic external fun carregarSf(nome: String): Int
    @JvmStatic external fun descarregarSf(id: Int)
    @JvmStatic external fun programa(ch: Int, sf: Int, banco: Int, prog: Int): Int
    @JvmStatic external fun nota(ch: Int, k: Int, v: Int)
    @JvmStatic external fun cc(ch: Int, n: Int, v: Int)
    @JvmStatic external fun vol(ch: Int, v: Int)
    @JvmStatic external fun volPendente(ch: Int, v: Int)
    @JvmStatic external fun param(qual: Int, v: Int)
    @JvmStatic external fun geral(v: Int)
    @JvmStatic external fun metro(on: Boolean, bpm: Float)
    @JvmStatic external fun silencio()
    @JvmStatic external fun tudoOff(ch: Int)
    @JvmStatic external fun rota(on: IntArray, mao: IntArray, tec: IntArray, divisao: Boolean, ponto: Int, pedalModo: Int)
    @JvmStatic external fun esperarPonto(on: Boolean)
    @JvmStatic external fun teclas(st: Int, d1: Int, d2: Int, teclado: Int): Int
    @JvmStatic external fun polifonia(n: Int)
    @JvmStatic external fun qualidade(metodo: Int)
    @JvmStatic external fun modoReverb(modo: Int)
    @JvmStatic external fun nucleosRapidos(on: Boolean)
    @JvmStatic external fun automatico(on: Boolean)
    @JvmStatic external fun buffer(rajadas: Int)
    @JvmStatic external fun zerar()
    @JvmStatic external fun gravarIniciar(fd: Int): Boolean
    @JvmStatic external fun gravarParar(): Double
    @JvmStatic external fun info(): String
}
