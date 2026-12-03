plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "de.lostandfound.widget"
    compileSdk = 35

    defaultConfig {
        applicationId = "de.lostandfound.widget"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"

        // Adresse der veröffentlichten Portfolio-Seite (GitHub Pages).
        buildConfigField("String", "SITE_URL", "\"https://urbeckxx.github.io/lost-places-portfolio/\"")
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}
