package com.torapapa007.kinkogs;

import android.os.Bundle;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SyncKeepAlivePlugin.class);
        registerPlugin(BackupPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onPause() {
        super.onPause();
        // 同期中は別アプリや別タブへ切り替えても JS タイマー（sleep / API ループ）を継続させる
        if (SyncKeepAliveService.isRunning() && getBridge() != null) {
            WebView wv = getBridge().getWebView();
            if (wv != null) {
                wv.resumeTimers();
            }
        }
    }
}
