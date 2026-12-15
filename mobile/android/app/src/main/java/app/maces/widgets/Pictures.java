package app.maces.widgets;

import android.graphics.*;
import android.util.Base64;
import java.net.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;

final class Pictures {
    private static final ExecutorService pool=Executors.newFixedThreadPool(4);
    static final Map<String,Bitmap> cache=Collections.synchronizedMap(new LinkedHashMap<String,Bitmap>(32,.75f,true){
        private static final long serialVersionUID=1L;
        protected boolean removeEldestEntry(Map.Entry<String,Bitmap> e){return size()>32;}
    });
    static Bitmap load(String source) throws Exception {
        byte[] bytes;
        boolean embedded=source.startsWith("data:image/jpeg;base64,");
        if(embedded) bytes=Base64.decode(source.substring(source.indexOf(',')+1),Base64.DEFAULT);
        else {
            Bitmap cached=cache.get(source);
            if(cached!=null)return cached;
            if(!(source.startsWith("/assets/av/")||source.startsWith("https://coin-images.coingecko.com/")||source.startsWith("https://assets.coingecko.com/")))return null;
            URL url=new URL(source.startsWith("/")?Feed.ROOT+source:source);
            HttpURLConnection c=(HttpURLConnection)url.openConnection();
            c.setInstanceFollowRedirects(false);c.setConnectTimeout(900);c.setReadTimeout(1000);
            try(InputStream in=c.getInputStream(); ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] buf=new byte[4096];int n;
                while((n=in.read(buf))!=-1){if(out.size()+n>262144)return null;out.write(buf,0,n);}
                bytes=out.toByteArray();
            } finally {c.disconnect();}
        }
        BitmapFactory.Options o=new BitmapFactory.Options();o.inJustDecodeBounds=true;
        BitmapFactory.decodeByteArray(bytes,0,bytes.length,o);
        o.inJustDecodeBounds=false;
        while(Math.max(o.outWidth,o.outHeight)>128*o.inSampleSize)o.inSampleSize=Math.max(1,2*o.inSampleSize);
        Bitmap result=BitmapFactory.decodeByteArray(bytes,0,bytes.length,o);
        if(!embedded&&result!=null)cache.put(source,result);
        return result;
    }
    static void attach(Face.Item[]... lists){
        Map<String,Future<Bitmap>> tasks=new HashMap<>();
        for(Face.Item[] list:lists)for(Face.Item item:list){
            String src=item.image;
            if(!src.isEmpty()&&!tasks.containsKey(src))tasks.put(src,pool.submit(()->load(src)));
        }
        long end=android.os.SystemClock.elapsedRealtime()+1900;
        for(Face.Item[] list:lists)for(Face.Item item:list){
            Future<Bitmap> f=tasks.get(item.image);
            if(f!=null)try{item.photo=f.get(Math.max(0,end-android.os.SystemClock.elapsedRealtime()),TimeUnit.MILLISECONDS);}catch(Exception ignored){}
        }
    }
}
