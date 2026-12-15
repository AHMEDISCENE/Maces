package app.maces.widgets;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.widget.*;
import android.view.*;
import android.text.InputType;

public class Setup extends Activity {
    private int ink,tint,paper,muted;
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private GradientDrawable rounded(int color){
        GradientDrawable r=new GradientDrawable();r.setColor(color);r.setCornerRadius(dp(16));return r;
    }
    private TextView label(String s,int size,boolean bold){
        TextView t=new TextView(this); t.setText(s); t.setTextSize(size);
        t.setTextColor(bold?ink:muted);
        if(bold)t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0,dp(8),0,dp(8)); return t;
    }
    private Button action(String s){
        Button b=new Button(this);b.setText(s);b.setAllCaps(false);b.setTextColor(ink);
        b.setBackground(rounded(tint)); b.setMinHeight(dp(48));return b;
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        render("");
    }
    private void render(String notice){
        SharedPreferences prefs=Feed.prefs(this);
        boolean linked=prefs.contains("key");
        String theme=prefs.getString("theme","blue");
        boolean dark=theme.equals("night"),green=theme.equals("pistachio");
        ink=dark?0xffeff4fb:green?0xff232b21:0xff173b56;
        muted=dark?0xffbbccdd:green?0xff596654:0xff536a7b;
        tint=dark?0xff263b5c:green?0xffcde7a2:0xffbfe4ea;
        paper=dark?0xff14213a:green?0xfffafbf6:0xfffafcff;
        LinearLayout box=new LinearLayout(this);box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(22),dp(54),dp(22),dp(48));
        box.addView(label("Maces Widgets",26,true));
        TextView status=label(notice.isEmpty()?(linked?"Connected":"Connect this phone"):notice,14,false);
        box.addView(status);
        Button open=action("Open widget settings");
        open.setOnClickListener(v->startActivity(new Intent(Intent.ACTION_VIEW,android.net.Uri.parse(Feed.ROOT+"/?widget=settings"))));
        if(!linked){
            box.addView(label("In Maces, go to Settings › Widgets and create a pairing code. Paste it here within five minutes.",15,false));
            EditText input=new EditText(this);
            input.setHint("Pairing code");input.setHintTextColor(muted);input.setTextColor(ink);
            input.setSingleLine(true);input.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
            box.addView(input);
            Button pair=action("Connect");box.addView(pair);
            pair.setOnClickListener(v->{
                String code=input.getText().toString().trim();
                if(!code.matches("[a-f0-9]{24}")){status.setText("Check the code");return;}
                input.setText("");pair.setEnabled(false);status.setText("Connecting…");
                Feed.queue.execute(()->{
                    try {
                        String key=Feed.request(code,null).getString("key");
                        prefs.edit().putString("key",key).apply();
                        refresh();
                    } catch(Exception e){runOnUiThread(()->{status.setText("Check your connection or create a new code.");pair.setEnabled(true);});}
                });
            });
            box.addView(label("",8,false));
        }
        box.addView(open);
        if(linked){
            Button sync=action("Refresh widgets");
            box.addView(label("",8,false));box.addView(sync);
            sync.setOnClickListener(v->{sync.setEnabled(false);status.setText("Refreshing…");Feed.queue.execute(this::refresh);});
        }
        box.addView(label("Choose a style",19,true));
        box.addView(label("Add as many as you like. Tap the period on Spotlight to choose one of your pinned tokens.",14,false));
        AppWidgetManager manager=AppWidgetManager.getInstance(this);
        Face.Data sample=Face.sample(theme);
        for(int i:new int[]{5,7,6,3,2,1,4,0}){
            LinearLayout row=new LinearLayout(this);row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(6),dp(8),dp(6),dp(8));
            ImageView img=new ImageView(this);
            AndroidFace preview=new AndroidFace(Face.WIDTH[i],Face.HEIGHT[i],1.5f);
            preview.draw(sample,i,0,Face.WIDTH[i],Face.HEIGHT[i]);
            img.setImageBitmap(preview.bitmap);
            img.setScaleType(ImageView.ScaleType.FIT_CENTER);row.addView(img,dp(112),dp(78));
            TextView name=label("   "+Face.NAMES[i],15,true);row.addView(name,new LinearLayout.LayoutParams(0,-2,1));
            row.addView(label("+",22,true));box.addView(row);
            row.setContentDescription("Add "+Face.NAMES[i]);
            row.setOnClickListener(v->{
                if(!linked){Toast.makeText(this,"Connect this phone first",Toast.LENGTH_SHORT).show();return;}
                if(!manager.isRequestPinAppWidgetSupported() || !manager.requestPinAppWidget(new ComponentName(this,Maces.styles[i]),null,null))
                    Toast.makeText(this,"Long press the home screen, then choose Widgets › Maces Widgets",Toast.LENGTH_LONG).show();
            });
        }
        if(linked){
            Button forget=action("Clear this phone");box.addView(forget);
            forget.setOnClickListener(v->Feed.queue.execute(()->{
                prefs.edit().clear().apply();Feed.refresh(this);
                runOnUiThread(()->render("Cleared. Disconnect in Maces to revoke access."));
            }));
        }
        ScrollView scroll=new ScrollView(this);scroll.setBackgroundColor(paper);scroll.addView(box);
        setContentView(scroll);
    }
    private void refresh(){
        boolean ok=Feed.refresh(this);
        runOnUiThread(()->render(ok?"Connected · widgets refreshed":Feed.prefs(this).contains("key")?"Paired · refresh unavailable":"Connection expired"));
    }
}
