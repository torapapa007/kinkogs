package com.torapapa007.kinkogs;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "BackupIO")
public class BackupPlugin extends Plugin {
    private String pendingExportContent = null;

    @PluginMethod
    public void exportJson(PluginCall call) {
        String filename = call.getString("filename", "kinkogs-backup.json");
        String content = call.getString("content", "");
        pendingExportContent = content;

        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/json");
        intent.putExtra(Intent.EXTRA_TITLE, filename);
        startActivityForResult(call, intent, "onExportResult");
    }

    @ActivityCallback
    private void onExportResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            pendingExportContent = null;
            return;
        }
        String content = pendingExportContent;
        pendingExportContent = null;

        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject out = new JSObject();
            out.put("saved", false);
            out.put("cancelled", true);
            call.resolve(out);
            return;
        }

        Uri uri = result.getData().getData();
        try (OutputStream os = getContext().getContentResolver().openOutputStream(uri)) {
            if (os == null) {
                call.reject("Could not open output stream.");
                return;
            }
            byte[] bytes = (content != null ? content : "").getBytes(StandardCharsets.UTF_8);
            os.write(bytes);
            os.flush();
            JSObject out = new JSObject();
            out.put("saved", true);
            out.put("cancelled", false);
            out.put("bytes", bytes.length);
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Export failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void importJson(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain", "application/octet-stream"});
        startActivityForResult(call, intent, "onImportResult");
    }

    @ActivityCallback
    private void onImportResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject out = new JSObject();
            out.put("cancelled", true);
            call.resolve(out);
            return;
        }

        Uri uri = result.getData().getData();
        try (InputStream is = getContext().getContentResolver().openInputStream(uri)) {
            if (is == null) {
                call.reject("Could not open input stream.");
                return;
            }
            BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            char[] buf = new char[8192];
            int n;
            while ((n = br.read(buf)) != -1) {
                sb.append(buf, 0, n);
            }
            JSObject out = new JSObject();
            out.put("cancelled", false);
            out.put("content", sb.toString());
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Import failed: " + e.getMessage());
        }
    }
}
