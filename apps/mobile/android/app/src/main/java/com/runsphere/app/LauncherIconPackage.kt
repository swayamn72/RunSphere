package com.runsphere.app

import android.content.ComponentName
import android.content.pm.PackageManager
import android.os.Build
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

class LauncherIconPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(LauncherIconModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}

internal class LauncherIconModule(context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {
  private val manager = context.packageManager
  private val dark = ComponentName(context, "com.runsphere.app.MainActivity")
  private val light = ComponentName(context, "com.runsphere.app.LauncherLight")

  override fun getName() = "TurfrLauncherIcon"

  @ReactMethod
  fun getIcon(promise: Promise) {
    try {
      val isLight = manager.getComponentEnabledSetting(light) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
      promise.resolve(if (isLight) "light" else "dark")
    } catch (error: Exception) {
      promise.reject("APP_ICON_READ_FAILED", error)
    }
  }

  @ReactMethod
  fun setIcon(icon: String, promise: Promise) {
    val (selected, previous) = when (icon) {
      "light" -> light to dark
      "dark" -> dark to light
      else -> {
        promise.reject("APP_ICON_INVALID", "Unknown launcher icon")
        return
      }
    }
    val enabled = PackageManager.COMPONENT_ENABLED_STATE_ENABLED
    val disabled = PackageManager.COMPONENT_ENABLED_STATE_DISABLED
    val flags = PackageManager.DONT_KILL_APP
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        manager.setComponentEnabledSettings(listOf(
          PackageManager.ComponentEnabledSetting(selected, enabled, flags),
          PackageManager.ComponentEnabledSetting(previous, disabled, flags)
        ))
      } else {
        // Enable the replacement first so an interrupted switch leaves a way to launch.
        manager.setComponentEnabledSetting(selected, enabled, flags)
        manager.setComponentEnabledSetting(previous, disabled, flags)
      }
      promise.resolve(icon)
    } catch (error: Exception) {
      promise.reject("APP_ICON_CHANGE_FAILED", error)
    }
  }
}
