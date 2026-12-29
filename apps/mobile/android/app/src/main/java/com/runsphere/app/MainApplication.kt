package com.runsphere.app

import android.app.Application
import android.content.ComponentCallbacks2
import android.content.res.Configuration

import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.ReactPackage
import com.facebook.react.ReactHost
import com.facebook.react.common.ReleaseLevel
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint

import expo.modules.ApplicationLifecycleDispatcher
import expo.modules.ExpoReactHostFactory

class MainApplication : Application(), ReactApplication {

  // Kept as a handle so memory callbacks can tell whether a host exists without creating one.
  private val reactHostDelegate = lazy {
    ExpoReactHostFactory.getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
        }
    )
  }

  override val reactHost: ReactHost by reactHostDelegate

  override fun onCreate() {
    super.onCreate()
    DefaultNewArchitectureEntryPoint.releaseLevel = try {
      ReleaseLevel.valueOf(BuildConfig.REACT_NATIVE_RELEASE_LEVEL.uppercase())
    } catch (e: IllegalArgumentException) {
      ReleaseLevel.STABLE
    }
    loadReactNative(this)
    ApplicationLifecycleDispatcher.onApplicationCreate(this)
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    ApplicationLifecycleDispatcher.onConfigurationChanged(this, newConfig)
  }

  // Severe pressure only: UI_HIDDEN and the milder running levels are routine and would make
  // the map drop its caches on every app switch.
  @Suppress("DEPRECATION")
  override fun onTrimMemory(level: Int) {
    super.onTrimMemory(level)
    if (level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL ||
      level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND
    ) {
      emitMemoryWarning()
    }
  }

  @Deprecated("Deprecated in Java")
  override fun onLowMemory() {
    @Suppress("DEPRECATION")
    super.onLowMemory()
    emitMemoryWarning()
  }

  /** RN's AppState turns this device event into its `memoryWarning` listener call. */
  private fun emitMemoryWarning() {
    if (!reactHostDelegate.isInitialized()) return
    val context = reactHost.currentReactContext ?: return
    if (!context.hasActiveReactInstance()) return
    // The instance can still be torn down between the check and the emit.
    runCatching { context.emitDeviceEvent("memoryWarning", null) }
  }
}
