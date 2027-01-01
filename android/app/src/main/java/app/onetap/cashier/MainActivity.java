package app.onetap.cashier;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Bundle;
import android.webkit.HttpAuthHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.text.InputType;

/** Shows the OneTap shop screen from your own server. */
public class MainActivity extends Activity {
    private WebView web;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setFitsSystemWindows(true);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.setWebChromeClient(new WebChromeClient()); // needed for confirm() boxes
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) askAddress();
            }
            @Override
            public void onReceivedHttpAuthRequest(WebView v, HttpAuthHandler h, String host, String realm) {
                askPassword(h);
            }
        });
        setContentView(web);
        String url = getPreferences(MODE_PRIVATE).getString("url", null);
        if (url == null) askAddress(); else web.loadUrl(url);
    }

    private void askAddress() {
        EditText box = new EditText(this);
        box.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        box.setText(getPreferences(MODE_PRIVATE).getString("url", "http://localhost:3000"));
        new AlertDialog.Builder(this).setTitle("OneTap server address").setView(box)
            .setPositiveButton("Open", (d, w) -> {
                String url = box.getText().toString().trim();
                getPreferences(MODE_PRIVATE).edit().putString("url", url).apply();
                web.loadUrl(url);
            }).show();
    }

    private void askPassword(HttpAuthHandler handler) {
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        EditText user = new EditText(this);
        user.setHint("Username");
        EditText pass = new EditText(this);
        pass.setHint("Password");
        pass.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        form.addView(user);
        form.addView(pass);
        new AlertDialog.Builder(this).setTitle("Site password").setView(form).setCancelable(false)
            .setPositiveButton("OK", (d, w) -> handler.proceed(user.getText().toString(), pass.getText().toString()))
            .setNegativeButton("Cancel", (d, w) -> handler.cancel()).show();
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); else super.onBackPressed();
    }
}
