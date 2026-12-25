import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// chave de assinatura: fora do repositorio (o caminho e a senha vem de assinatura.properties)
val assinatura = Properties().apply {
    val f = rootProject.file("assinatura.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "br.gezielpf.synthtablet"
    compileSdk = 35
    ndkVersion = "27.2.12479018"

    defaultConfig {
        applicationId = "br.gezielpf.synthtablet"
        minSdk = 24
        targetSdk = 35
        versionCode = 10
        versionName = "a1.0"
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a") }
        externalNativeBuild {
            cmake {
                arguments += listOf("-DANDROID_STL=c++_shared", "-DCMAKE_BUILD_TYPE=Release")
                cppFlags += listOf("-std=c++17", "-O2")
                cFlags += listOf("-O2")
            }
        }
    }

    signingConfigs {
        create("synth") {
            if (assinatura.getProperty("arquivo") != null) {
                storeFile = file(assinatura.getProperty("arquivo"))
                storePassword = assinatura.getProperty("senha")
                keyAlias = assinatura.getProperty("apelido")
                keyPassword = assinatura.getProperty("senha")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (assinatura.getProperty("arquivo") != null) signingConfigs.getByName("synth") else signingConfigs.getByName("debug")
        }
    }

    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.22.1"
        }
    }

    buildFeatures { prefab = true }

    // o painel: os mesmos arquivos da versao para navegador, copiados na hora de montar o app
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("painel"))

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("com.google.oboe:oboe:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
}

val copiarPainel by tasks.registering(Sync::class) {
    from(rootProject.file("..")) {
        include("index.html", "*.js", "icone-192.png", "icone-512.png", "manifest.webmanifest")
        exclude("sw.js", "motor.js")
    }
    into(layout.buildDirectory.dir("painel/www"))
}
tasks.named("preBuild") { dependsOn(copiarPainel) }
