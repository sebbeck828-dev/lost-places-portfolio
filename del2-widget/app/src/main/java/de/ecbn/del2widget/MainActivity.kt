package de.ecbn.del2widget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.lifecycle.Observer
import androidx.work.WorkInfo
import androidx.work.WorkManager

/** Einstellungen: API-Schlüssel eintragen, Status sehen, Widget auf den Homescreen legen. */
class MainActivity : Activity() {

    private lateinit var repo: Del2Repository
    private lateinit var status: TextView
    private val workObserver = Observer<List<WorkInfo>> { infos ->
        if (infos.orEmpty().any { it.state.isFinished }) showStatus()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        repo = Del2Repository(this)
        status = findViewById(R.id.status)

        val keyInput = findViewById<EditText>(R.id.api_key)
        keyInput.setText(repo.apiKey)

        findViewById<Button>(R.id.button_save).setOnClickListener {
            repo.apiKey = keyInput.text.toString()
            status.text = getString(R.string.main_checking)
            RefreshWorker.schedule(this)
            RefreshWorker.refreshNow(this)
        }

        findViewById<Button>(R.id.button_get_key).setOnClickListener {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://dashboard.api-football.com/register")))
        }

        val manager = AppWidgetManager.getInstance(this)
        findViewById<Button>(R.id.button_pin).apply {
            if (manager.isRequestPinAppWidgetSupported) {
                setOnClickListener {
                    manager.requestPinAppWidget(ComponentName(this@MainActivity, Del2Widget::class.java), null, null)
                }
            } else {
                visibility = View.GONE
            }
        }

        // Status nach jedem Durchlauf des Workers neu anzeigen.
        WorkManager.getInstance(this).getWorkInfosForUniqueWorkLiveData("del2-now").observeForever(workObserver)
        showStatus()
    }

    override fun onDestroy() {
        WorkManager.getInstance(this).getWorkInfosForUniqueWorkLiveData("del2-now").removeObserver(workObserver)
        super.onDestroy()
    }

    override fun onResume() {
        super.onResume()
        showStatus()
    }

    private fun showStatus() {
        status.text = when {
            repo.apiKey.isBlank() -> getString(R.string.main_no_key)
            repo.lastError != null -> "⚠ ${repo.lastError}"
            repo.teamId >= 0 -> getString(R.string.main_ok, repo.teamName, repo.season, repo.season + 1)
            else -> getString(R.string.main_checking)
        }
    }
}
