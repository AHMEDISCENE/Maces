package app.maces.widgets;

import android.app.PendingIntent;
import android.appwidget.*;
import android.content.*;
import android.graphics.*;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;
import org.json.*;
import java.text.SimpleDateFormat;
import java.util.*;

public class Maces extends AppWidgetProvider {
    static final int[] rows={R.id.row0,R.id.row1,R.id.row2,R.id.row3,R.id.row4};
    static final int[] labels={R.id.ticker0,R.id.ticker1,R.id.ticker2,R.id.ticker3,R.id.ticker4};
    static final int[] plots={R.id.line0,R.id.line1,R.id.line2,R.id.line3,R.id.line4};
    static final int[] prices={R.id.price0,R.id.price1,R.id.price2,R.id.price3,R.id.price4};
    static final int[] moves={R.id.pct0,R.id.pct1,R.id.pct2,R.id.pct3,R.id.pct4};
    @Override public void onUpdate(Context c, AppWidgetManager m, int[] ids) { update(c); }
    @Override public void onAppWidgetOptionsChanged(Context c, AppWidgetManager m, int id, Bundle o) { update(c); }
    private void update(Context c) {
        PendingResult result = goAsync();
        Feed.queue.execute(() -> { try { Feed.refresh(c); } finally { result.finish(); } });
    }
    static void show(Context c, JSONObject d, String message) {
        AppWidgetManager manager = AppWidgetManager.getInstance(c);
        for(int id: manager.getAppWidgetIds(new ComponentName(c,Maces.class))) {
            Bundle size = manager.getAppWidgetOptions(id);
            int w=size.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH);
            int h=size.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT);
            RemoteViews v = new RemoteViews(c.getPackageName(),R.layout.card);
            Intent open = d==null ? new Intent(c,Setup.class) : new Intent(Intent.ACTION_VIEW,Uri.parse(Feed.ROOT));
            v.setOnClickPendingIntent(R.id.card, PendingIntent.getActivity(c,0,open,PendingIntent.FLAG_IMMUTABLE));
            new Card(v,d).draw(w,h,message);
            manager.updateAppWidget(id,v);
        }
    }
    static class Card {
        final RemoteViews v;
        final JSONObject data;
        final int ink,accent;
        Card(RemoteViews views,JSONObject d) {
            v=views; data=d;
            String t=d==null?"blue":d.optString("theme");
            boolean dark=t.equals("night");
            ink=dark?0xFFEFF4FB:t.equals("pistachio")?0xFF232B21:0xFF173B56;
            accent=dark?0xFFA9C4ED:t.equals("pistachio")?0xFF2F4A1F:0xFF08756C;
            v.setInt(R.id.card,"setBackgroundResource",dark?R.drawable.night:t.equals("pistachio")?R.drawable.pistachio:R.drawable.blue);
        }
        void text(int id,String s,int color) {
            v.setTextViewText(id,s); v.setTextColor(id,color);
            v.setViewVisibility(id,s.isEmpty()?View.GONE:View.VISIBLE);
        }
        String time(long at) { return new SimpleDateFormat("HH:mm",Locale.getDefault()).format(new Date(at)); }
        void row(int i,String name,String value,String change,JSONArray line) {
            v.setViewVisibility(rows[i],View.VISIBLE);
            text(labels[i],name,ink); text(prices[i],value,ink);
            int color=change.startsWith("+")?accent:ink;
            text(moves[i],change,color);
            boolean graph=line!=null && line.length()>1;
            v.setViewVisibility(plots[i],graph?View.VISIBLE:View.GONE);
            if(!graph) return;
            Bitmap image=Bitmap.createBitmap(144,66,Bitmap.Config.ARGB_8888);
            Canvas canvas=new Canvas(image);
            Paint pen=new Paint(Paint.ANTI_ALIAS_FLAG);
            pen.setColor(color); pen.setStrokeWidth(4); pen.setStyle(Paint.Style.STROKE);
            Path path=new Path();
            double min=Double.MAX_VALUE,max=0;
            for(int j=0;j<line.length();j++){double x=line.optDouble(j);min=Math.min(min,x);max=Math.max(max,x);}
            for(int j=0;j<line.length();j++){
                float x=2+140f*j/(line.length()-1);
                float y=max==min?33:60-54*(float)((line.optDouble(j)-min)/(max-min));
                if(j==0) path.moveTo(x,y); else path.lineTo(x,y);
            }
            canvas.drawPath(path,pen); v.setImageViewBitmap(plots[i],image);
        }
        void market(JSONArray list,int start,int count) {
            if(list==null || list.length()==0) {
                row(start,list==null?"Unavailable":start==0?"Star tokens in Explore":"No trends","","",null); return;
            }
            for(int i=0;i<Math.min(count,list.length());i++){
                JSONObject x=list.optJSONObject(i);
                row(i+start,x.optString("symbol"),x.optString("price"),x.optString("change"),x.optJSONArray("line"));
            }
        }
        void draw(int w,int h,String message) {
            for(int id:rows) v.setViewVisibility(id,View.GONE);
            boolean wide=w>=240, large=wide && h>=240, watch=wide&&!large;
            text(R.id.heading, data==null?"Maces":watch?"Maces   /   Watchlist · 24h":large?"Maces   /   Overview":"Maces · Portfolio",accent);
            text(R.id.total,"",ink); text(R.id.move,"",ink);
            if(data==null){ text(R.id.move,message,ink); text(R.id.caption,"Tap to open",accent); return; }
            long at=data.optLong("at");
            if(watch) market(data.optJSONArray("coins"),0,3);
            else {
                JSONObject p=data.optJSONObject("account");
                if(p==null) text(R.id.move,data.optBoolean("balance")?"Unavailable":"Balance hidden",ink);
                else {
                    text(R.id.total,p.optString("total"),ink);
                    text(R.id.move,"24h  "+p.optString("change")+(wide?"   "+p.optString("amount"):""),ink);
                    at=Math.min(at,p.optLong("at",at));
                }
                if(large) {
                    row(0,"Trending · 24h","","",null);
                    market(data.optJSONArray("trending"),1,2);
                    JSONArray pins=data.optJSONArray("pins");
                    if(!data.optBoolean("group")) row(3,"Group calls hidden","","",null);
                    else if(pins==null||pins.length()==0) row(3,pins==null?"Calls unavailable":"No active calls","","",null);
                    else for(int i=0;i<Math.min(2,pins.length());i++){
                        JSONObject x=pins.optJSONObject(i);
                        row(3+i,x.optString("symbol"),"Group · "+x.optString("action"),new SimpleDateFormat("MMM d",Locale.getDefault()).format(new Date(x.optLong("at"))),null);
                    }
                }
            }
            text(R.id.caption,(System.currentTimeMillis()-at>3600000?"Stale · ":"")+time(at)+(wide?"   ·   CoinGecko":" · CG"),ink);
        }
    }
}
