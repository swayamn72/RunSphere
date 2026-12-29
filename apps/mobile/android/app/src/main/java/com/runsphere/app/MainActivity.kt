package com.runsphere.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle

import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

import expo.modules.ReactActivityDelegateWrapper

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // Set the theme to AppTheme BEFORE onCreate to support
    // coloring the background, status bar, and navigation bar.
    // This is required for expo-splash-screen.
    setTheme(R.style.AppTheme);
    intent?.let(::asHealthPermissionsLink)
    super.onCreate(null)
  }

  override fun onNewIntent(intent: Intent) {
    asHealthPermissionsLink(intent)
    super.onNewIntent(intent)
  }

  // Health Connect opens the app to ask why it wants access (ADR-0020 4d):
  // ACTION_SHOW_PERMISSIONS_RATIONALE on Android 13 and older, and
  // VIEW_PERMISSION_USAGE through the ViewPermissionUsageActivity alias on 14
  // and newer. Rewritten as an ordinary link, JavaScript reads it through
  // Linking and shows the screen; no other native code is needed.
  private fun asHealthPermissionsLink(intent: Intent) {
    if (intent.action == "androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE" ||
        intent.action == "android.intent.action.VIEW_PERMISSION_USAGE") {
      intent.action = Intent.ACTION_VIEW
      intent.data = Uri.parse("runsphere://health-permissions")
    }
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "main"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate {
    return ReactActivityDelegateWrapper(
          this,
          BuildConfig.IS_NEW_ARCHITECTURE_ENABLED,
          object : DefaultReactActivityDelegate(
              this,
              mainComponentName,
              fabricEnabled
          ){})
  }

  // A task opened through a link is not necessarily a launcher task. Android
  // may finish its root on Back even on Android 12+, resetting the React UI.
  override fun invokeDefaultOnBackPressed() {
    if (!moveTaskToBack(false)) {
      super.invokeDefaultOnBackPressed()
    }
  }
}
