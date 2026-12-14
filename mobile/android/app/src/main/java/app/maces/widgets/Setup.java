package app.maces.widgets;

import android.app.*;
import android.os.Bundle;
import android.widget.*;
import android.view.*;
import android.text.InputType;

public class Setup extends Activity {
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = (int)(24*getResources().getDisplayMetrics().density);
        box.setPadding(pad,pad*3,pad,pad);
        TextView intro = new TextView(this);
        intro.setTextSize(18);
        intro.setText("Maces Widgets\n\nIn Maces, open Settings › Appearance › Home screen widgets. Paste your code below.\n\nAdd Maces from your home screen’s widget picker. Resize for portfolio, watchlist or overview.");
        EditText input = new EditText(this);
        input.setHint("Pairing code");
        input.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        Button pair = new Button(this), forget = new Button(this);
        pair.setText("Connect");
        forget.setText("Clear this phone");
        TextView status = new TextView(this);
        if (Feed.prefs(this).contains("key")) status.setText("Paired");
        box.addView(intro); box.addView(input); box.addView(pair); box.addView(forget); box.addView(status);
        ScrollView scroll = new ScrollView(this); scroll.addView(box); setContentView(scroll);
        pair.setOnClickListener(v -> {
            String code = input.getText().toString().trim();
            if(!code.matches("[a-f0-9]{24}")) { status.setText("Check the code"); return; }
            input.setText(""); pair.setEnabled(false); status.setText("Connecting…");
            Feed.queue.execute(() -> {
                try {
                    String key = Feed.request(code,null).getString("key");
                    Feed.prefs(this).edit().putString("key",key).apply();
                    runOnUiThread(() -> status.setText("Paired"));
                    Feed.refresh(this);
                } catch(Exception e) { runOnUiThread(() -> status.setText("Check the code or connection and try again.")); }
                finally { runOnUiThread(() -> pair.setEnabled(true)); }
            });
        });
        forget.setOnClickListener(v -> Feed.queue.execute(() -> {
            Feed.prefs(this).edit().clear().apply();
            Feed.refresh(this);
            runOnUiThread(() -> status.setText("Cleared. Disconnect in Maces Settings to revoke access."));
        }));
    }
}
