package com.torapapa007.kinkogs;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SyncKeepAlive")
public class SyncKeepAlivePlugin extends Plugin {
    private static final int REQ_NOTIF = 4201;

    @PluginMethod
    public void start(PluginCall call) {
        String title = call.getString("title", "Kinkogs");
        String text = call.getString("text", "Syncing Discogs credits…");

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && getActivity() != null) {
            int perm = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS);
            if (perm != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(getActivity(), new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
            }
        }

        Intent intent = new Intent(getContext(), SyncKeepAliveService.class);
        intent.setAction(SyncKeepAliveService.ACTION_START);
        intent.putExtra(SyncKeepAliveService.EXTRA_TITLE, title);
        intent.putExtra(SyncKeepAliveService.EXTRA_TEXT, text);
        ContextCompat.startForegroundService(getContext(), intent);

        resumeWebViewTimers();
        call.resolve();
    }

    @PluginMethod
    public void update(PluginCall call) {
        if (!SyncKeepAliveService.isRunning()) {
            call.resolve();
            return;
        }
        String title = call.getString("title", "Kinkogs");
        String text = call.getString("text", "Syncing Discogs credits…");

        Intent intent = new Intent(getContext(), SyncKeepAliveService.class);
        intent.setAction(SyncKeepAliveService.ACTION_UPDATE);
        intent.putExtra(SyncKeepAliveService.EXTRA_TITLE, title);
        intent.putExtra(SyncKeepAliveService.EXTRA_TEXT, text);
        getContext().startService(intent);
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Intent intent = new Intent(getContext(), SyncKeepAliveService.class);
        intent.setAction(SyncKeepAliveService.ACTION_STOP);
        getContext().startService(intent);
        call.resolve();
    }

    private void resumeWebViewTimers() {
        if (getBridge() != null && getBridge().getWebView() != null) {
            final WebView wv = getBridge().getWebView();
            wv.post(wv::resumeTimers);
        }
    }
}
