plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.dharana.android"
    compileSdk = 36
    buildToolsVersion = "36.0.0"

    defaultConfig {
        applicationId = "app.dharana.android"
        minSdk = 24
        targetSdk = 36
        versionCode = 3
        versionName = "1.2"
    }

    // The pages the app shows: the repository's static folder, copied in by the task below.
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("pages"))

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        abortOnError = true
        checkReleaseBuilds = false
    }
}

// Copies the pages into the build each time, so there is one copy to edit and none to commit twice.
val copyPages = tasks.register<Sync>("copyPages") {
    from(rootProject.file("../static"))
    into(layout.buildDirectory.dir("pages/static"))
}
tasks.named("preBuild") { dependsOn(copyPages) }

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.activity:activity-ktx:1.10.1")
    testImplementation("junit:junit:4.13.2")
}
