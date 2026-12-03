package de.lostandfound.widget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.widget.Button

/** Minimale Start-Activity: erklärt das Widget und kann es direkt auf den Homescreen legen. */
class MainActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        val manager = AppWidgetManager.getInstance(this)
        findViewById<Button>(R.id.button_pin).apply {
            if (manager.isRequestPinAppWidgetSupported) {
                setOnClickListener {
                    manager.requestPinAppWidget(ComponentName(this@MainActivity, LostPlacesWidget::class.java), null, null)
                }
            } else {
                visibility = View.GONE
            }
        }
        findViewById<Button>(R.id.button_site).setOnClickListener {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(BuildConfig.SITE_URL)))
        }
    }
}
