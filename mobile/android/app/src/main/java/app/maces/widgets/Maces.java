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
    static final int[] portraits={R.id.profile0,R.id.profile1,R.id.profile2,R.id.profile3,R.id.profile4};
    static final int[] flips={R.id.flip0,R.id.flip1,R.id.flip2,R.id.flip3,R.id.flip4};
    private static final AtomicBoolean busy=new AtomicBoolean();
    @Override public void onUpdate(Context c,AppWidgetManager m,int[] ids){update(c);}
    @Override public void onAppWidgetOptionsChanged(Context c,AppWidgetManager m,int id,Bundle o){update(c);}
    @Override public void onDeleted(Context c,int[] ids){
        for(int id:ids) Feed.prefs(c).edit().remove("focus"+id).remove("mode"+id).apply();
    }
    private void update(Context c) {
        if(!busy.compareAndSet(false,true)) return;
        PendingResult result=goAsync();
        Feed.queue.execute(()->{
            try { Feed.refresh(c); }
            finally { busy.set(false); if(result!=null)result.finish(); }
        });
    }
    static double[] line(JSONArray a){
        double[] out=new double[a==null?0:a.length()];
        for(int i=0;i<out.length;i++)out[i]=a.optDouble(i,0);
        return out;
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
            JSONArray moves=row.optJSONArray("rotation");
            if(moves!=null){
                entries[i].rotation=new String[moves.length()];
                for(int k=0;k<moves.length();k++){
                    JSONObject call=moves.optJSONObject(k);
                    entries[i].rotation[k]=call.optString("symbol")+"  "+call.optString("move");
                }
            }
            Face.Item item=entries[i];
            item.original=item.change;item.originalSource=row.optString("source","");
            item.originalLine=item.line;item.calls=row.optString("calls","");item.portfolio=row.optString("portfolio","");
            item.callLine=line(row.optJSONArray("callLine"));item.portfolioLine=line(row.optJSONArray("portfolioLine"));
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
                w=Math.max(style==1?120:240,w); h=Math.max(style==0?215:style==7?260:style==5?180:style==6?165:style==3?145:128,h);
                int focus=0;
                String token=Feed.prefs(c).getString("focus"+id,"");
                for(int i=0;i<data.coins.length;i++) if(token.equals(data.coins[i].address))focus=i;
                if(json!=null){
                    long at=json.optLong("at");
                    JSONObject p=json.optJSONObject("account");
                    if((style==0||style==1)&&p!=null)at=Math.min(at,p.optLong("at",at));
                    data.stamp=(System.currentTimeMillis()-at>3600000?"Stale · ":"")+new SimpleDateFormat("HH:mm",Locale.getDefault()).format(new Date(at));
                }
                boolean social=style==5||style==7;
                data.mode=social?Feed.prefs(c).getString("mode"+id,""):"";
                if(social) for(Face.Item item:style==5?data.calls:data.chats)
                    if(!item.address.isEmpty())item.select(data.mode);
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
                int count=style==6?Math.min(entries.length,3):entries.length;
                if(list) for(int i=0;i<rows.length;i++){
                    v.setViewVisibility(rows[i],i<count?View.VISIBLE:View.GONE);
                    if(i<count){
                        Face.Item coin=entries[i];
                        v.setContentDescription(rows[i],"Open "+coin.name);
                        boolean chat=style==5||style==7;
                        String target=chat?"/?chat="+coin.address+"&widget=chat":style==6?route:"/?widget="+Uri.encode(coin.address);
                        v.setOnClickPendingIntent(rows[i],open(c,target));
                        v.removeAllViews(flips[i]);
                        boolean ring=chat&&!coin.change.equals("—")&&!coin.change.isEmpty();
                        v.setViewVisibility(portraits[i],ring?View.VISIBLE:View.GONE);
                        if(ring){
                            v.setContentDescription(portraits[i],"Performance for "+coin.name);
                            v.setOnClickPendingIntent(portraits[i],open(c,"/?chat="+coin.address+"&widget=ring&source="+coin.source));
                        }
                        if(chat)for(String label:coin.rotation){
                            RemoteViews line=new RemoteViews(c.getPackageName(),R.layout.call_line);
                            line.setTextViewText(R.id.move,label);
                            line.setTextColor(R.id.move,face.muted);
                            line.setViewPadding(R.id.move,Math.round(49*c.getResources().getDisplayMetrics().density),Math.round(18*c.getResources().getDisplayMetrics().density),Math.round((w-49-(w-65)*.41f)*c.getResources().getDisplayMetrics().density),0);
                            v.addView(flips[i],line);
                        }
                        if(style==6)for(int k=i;k<entries.length;k+=count){
                            Face.Item alert=entries[k];
                            RemoteViews line=new RemoteViews(c.getPackageName(),R.layout.alert_line);
                            line.setTextViewText(R.id.quote,alert.name+"\n"+alert.price);
                            line.setTextColor(R.id.quote,face.ink);
                            line.setTextViewText(R.id.target,alert.change);
                            line.setTextColor(R.id.target,face.accent);
                            if(alert.photo instanceof android.graphics.Bitmap)line.setImageViewBitmap(R.id.token,(android.graphics.Bitmap)alert.photo);
                            else line.setViewVisibility(R.id.token,View.GONE);
                            v.addView(flips[i],line);
                        }

                    }
                }
                boolean choose=style==2&&data.coins.length>1;
                v.setViewVisibility(R.id.choose,choose||social?View.VISIBLE:View.GONE);
                if(social){
                    v.setContentDescription(R.id.choose,"Ring preference");
                    Intent preferences=new Intent(c,Choose.class).putExtra("widget",id).putExtra("rings",true)
                        .putExtra("names",new String[]{"Follow chat preferences","Show calls","Show portfolio"})
                        .putExtra("tokens",new String[]{"","calls","portfolio"});
                    v.setOnClickPendingIntent(R.id.choose,PendingIntent.getActivity(c,id,preferences,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE));
                }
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
