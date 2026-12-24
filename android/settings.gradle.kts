pluginManagement {
    repositories { google(); maven("https://repo1.maven.org/maven2/"); mavenCentral(); maven("https://maven-central.storage-download.googleapis.com/maven2/"); gradlePluginPortal() }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories { google(); maven("https://repo1.maven.org/maven2/"); mavenCentral(); maven("https://maven-central.storage-download.googleapis.com/maven2/") }
}
rootProject.name = "SynthTablet"
include(":app")
