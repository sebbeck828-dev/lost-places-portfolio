plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "de.ecbn.del2widget"
    compileSdk = 35

    defaultConfig {
        applicationId = "de.ecbn.del2widget"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"

        // Team, nach dem in der API gesucht wird, und wie es im Widget heißt.
        buildConfigField("String", "TEAM_SEARCH", "\"Nauheim\"")
        buildConfigField("String", "TEAM_LABEL", "\"EC BAD NAUHEIM\"")
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.work:work-runtime-ktx:2.10.0")

    testImplementation("junit:junit:4.13.2")
    // org.json ist auf Android eingebaut, in lokalen JVM-Tests aber nur als Stub vorhanden.
    testImplementation("org.json:json:20240303")
}
