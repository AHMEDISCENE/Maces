package app.maces.widgets;

import android.app.PendingIntent;
import android.appwidget.*;
import android.content.*;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;
import org.json.*;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;

public class Maces extends AppWidgetProvider {
    static final Class<?>[] styles={Maces.class,Portfolio.class,Spotlight.class,Charts.class,Watchlist.class,Calls.class,Alerts.class,Chats.class};
    static final int[] rows={R.id.first,R.id.second,R.id.third,R.id.fourth,R.id.fifth};
    private static final AtomicBoolean busy=new AtomicBoolean();
    @Override public void onUpdate(Context c,AppWidgetManager m,int[] ids){update(c);}
    @Override public void onAppWidgetOptionsChanged(Context c,AppWidgetManager m,int id,Bundle o){update(c);}
    @Override public void onDeleted(Context c,int[] ids){
        for(int id:ids) Feed.prefs(c).edit().remove("focus"+id).apply();
    }
    private void update(Context c) {
        if(!busy.compareAndSet(false,true)) return;
        PendingResult result=goAsync();
        Feed.queue.execute(()->{
            try { Feed.refresh(c); }
            finally { busy.set(false); if(result!=null)result.finish(); }
        });
    }
    static Face.Item[] items(JSONArray list,boolean calls){
        if(list==null)return new Face.Item[0];
        Face.Item[] entries=new Face.Item[list.length()];
        for(int i=0;i<entries.length;i++){
            JSONObject row=list.optJSONObject(i);
            JSONArray line=row.optJSONArray("line");
            double[] points=new double[line==null?0:line.length()];
            for(int j=0;j<points.length;j++) points[j]=line.optDouble(j,0);
            String value=calls?new SimpleDateFormat("MMM d, HH:mm",Locale.getDefault()).format(new Date(row.optLong("at"))):row.optString("price");
            entries[i]=new Face.Item(row.optString("symbol"),value,row.optString(calls?"action":"change"),
                row.optString("period",row.optString("change")),row.optString("address"),points);
            entries[i].image=row.optString("image","");
        }
        return entries;
    }
    static Face.Data parse(JSONObject d,String message){
        Face.Data result=new Face.Data();
        if(d==null){result.error=message;return result;}
        result.theme=d.optString("theme");
        result.frame=d.optString("frame","1d").toUpperCase(Locale.US);
        result.coins=items(d.optJSONArray("coins"),false);
        result.trends=items(d.optJSONArray("trending"),false);
        result.calls=items(d.optJSONArray("pins"),true);
        Face.Item[] selected=items(d.optJSONArray("chatCalls"),false);
        if(selected.length>0)result.calls=selected;
        result.chats=items(d.optJSONArray("conversations"),false);
        result.alerts=items(d.optJSONArray("alerts"),false);
        if(d.optBoolean("alertsEnabled"))result.emptyAlerts="No active alerts";
        if(d.optBoolean("unavailable"))result.emptyAlerts=result.emptyCalls="Update unavailable";
        Pictures.attach(result.calls,result.chats,result.alerts,result.coins);
        if(d.isNull("coins"))result.emptyCoins="Watchlist unavailable";
        if(d.optBoolean("group"))result.emptyCalls=d.isNull("pins")?"Calls unavailable":"No active calls";
        JSONObject account=d.optJSONObject("account");
        if(account!=null){
            result.total=account.optString("total"); result.move=account.optString("change");result.amount=account.optString("amount");
        } else if(d.optBoolean("balance")) result.total="Unavailable";
        return result;
    }
    static PendingIntent open(Context c,String suffix){
        return PendingIntent.getActivity(c,0,new Intent(Intent.ACTION_VIEW,Uri.parse(Feed.ROOT+suffix)),PendingIntent.FLAG_IMMUTABLE);
    }
    static void show(Context c,JSONObject json,String message){
        AppWidgetManager m=AppWidgetManager.getInstance(c);
        Face.Data data=parse(json,message);
        for(int style=0;style<styles.length;style++){
            for(int id:m.getAppWidgetIds(new ComponentName(c,styles[style]))){
                Bundle o=m.getAppWidgetOptions(id);
                boolean landscape=c.getResources().getConfiguration().orientation==android.content.res.Configuration.ORIENTATION_LANDSCAPE;
                int w=o.getInt(landscape?AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH:AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH);
                int h=o.getInt(landscape?AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT:AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT);
                if(w<=0)w=Face.WIDTH[style];
                if(h<=0)h=Face.HEIGHT[style];
                w=Math.max(style==1?120:240,w); h=Math.max(style==0?215:style==7?220:style==5?180:style==6?165:style==3?145:128,h);
                int focus=0;
                String token=Feed.prefs(c).getString("focus"+id,"");
                for(int i=0;i<data.coins.length;i++) if(token.equals(data.coins[i].address))focus=i;
                if(json!=null){
                    long at=json.optLong("at");
                    JSONObject p=json.optJSONObject("account");
                    if((style==0||style==1)&&p!=null)at=Math.min(at,p.optLong("at",at));
                    data.stamp=(System.currentTimeMillis()-at>3600000?"Stale · ":"")+new SimpleDateFormat("HH:mm",Locale.getDefault()).format(new Date(at));
                }
                AndroidFace face=new AndroidFace(w,h,c.getResources().getDisplayMetrics().density);
                face.draw(data,style,focus,w,h);
                RemoteViews v=new RemoteViews(c.getPackageName(),R.layout.card);
                v.setImageViewBitmap(R.id.card,face.bitmap);
                v.setContentDescription(R.id.card,face.description());
                String route="/?widget=portfolio";
                if(style==2&&data.coins.length>0)route="/?widget="+Uri.encode(data.coins[focus].address);
                if(style>=3)route=style==6&&json!=null&&json.optBoolean("alertsEnabled")?"/?widget=alerts":"/?widget=settings";
                v.setOnClickPendingIntent(R.id.card,json==null?PendingIntent.getActivity(c,0,new Intent(c,Setup.class),PendingIntent.FLAG_IMMUTABLE):open(c,route));
                Face.Item[] entries=style==5?data.calls:style==6?data.alerts:style==7?data.chats:data.coins;
                boolean list=style>=3&&entries.length>0&&(style!=5||!entries[0].address.isEmpty());
                v.setViewVisibility(R.id.targets,list?View.VISIBLE:View.GONE);
                if(list) for(int i=0;i<rows.length;i++){
                    v.setViewVisibility(rows[i],i<entries.length?View.VISIBLE:View.GONE);
                    if(i<entries.length){
                        Face.Item coin=entries[i];
                        v.setContentDescription(rows[i],"Open "+coin.name);
                        v.setOnClickPendingIntent(rows[i],open(c,style==7?"/?chat="+coin.address+"&reply=1":style==5?"/?chat="+coin.address+"&widget=calls":style==6?route:"/?widget="+Uri.encode(coin.address)));
                    }
                }
                boolean choose=style==2&&data.coins.length>1;
                v.setViewVisibility(R.id.choose,choose?View.VISIBLE:View.GONE);
                if(choose){
                    String[] names=new String[data.coins.length],tokens=new String[names.length];
                    for(int i=0;i<names.length;i++){
                        Face.Item x=data.coins[i]; tokens[i]=x.address;
                        names[i]=x.name+"   ·   "+x.address.substring(0,Math.min(5,x.address.length()));
                    }
                    Intent select=new Intent(c,Choose.class).putExtra("widget",id).putExtra("names",names).putExtra("tokens",tokens);
                    v.setOnClickPendingIntent(R.id.choose,PendingIntent.getActivity(c,id,select,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE));
                }
                m.updateAppWidget(id,v);
            }
        }
    }
}
