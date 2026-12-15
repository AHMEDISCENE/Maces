package app.maces.widgets;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Bundle;

public final class Choose extends Activity {
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        int id=getIntent().getIntExtra("widget",-1);
        String[] names=getIntent().getStringArrayExtra("names");
        String[] tokens=getIntent().getStringArrayExtra("tokens");
        if(id<0 || names==null || tokens==null){ finish(); return; }
        new AlertDialog.Builder(this).setTitle("Choose pinned chart")
            .setItems(names,(dialog,i)->{
                Feed.prefs(this).edit().putString("focus"+id,tokens[i]).apply();
                Feed.queue.execute(()->Feed.refresh(getApplicationContext()));
                finish();
            }).setOnCancelListener(v->finish()).show();
    }
}
