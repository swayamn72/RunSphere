package com.runsphere.app

import android.content.Context
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.install.model.UpdateAvailability

class AppUpdatePackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(AppUpdateModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}

internal class AppUpdateModule(context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {
  private val manager by lazy { AppUpdateManagerFactory.create(context) }
  private val preferences = context.getSharedPreferences("app_updates", Context.MODE_PRIVATE)

  override fun getName() = "TurfrAppUpdate"

  @ReactMethod
  fun check(promise: Promise) {
    manager.appUpdateInfo
      .addOnSuccessListener { info ->
        if (info.updateAvailability() != UpdateAvailability.UPDATE_AVAILABLE) {
          promise.resolve(null)
          return@addOnSuccessListener
        }
        promise.resolve(Arguments.createMap().apply {
          putInt("availableBuild", info.availableVersionCode())
          putInt("installedBuild", BuildConfig.VERSION_CODE)
          putInt("dismissedBuild", preferences.getInt("dismissed_build", 0))
        })
      }
      .addOnFailureListener { promise.reject("APP_UPDATE_CHECK_FAILED", it) }
  }

  @ReactMethod
  fun dismiss(build: Int) {
    preferences.edit().putInt("dismissed_build", build).apply()
  }
}
