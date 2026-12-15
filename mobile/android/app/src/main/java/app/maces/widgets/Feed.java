package app.maces.widgets;

import android.content.*;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;

final class Feed {
    static final String ROOT = "https://maces-production.up.railway.app";
    static final ExecutorService queue = Executors.newSingleThreadExecutor();
    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("widgets", Context.MODE_PRIVATE); }
    static JSONObject request(String code, String key) throws Exception {
        boolean pairing = code != null;
        HttpURLConnection h = (HttpURLConnection)new URL(ROOT+"/api/widgets/"+(pairing?"pair":"snapshot?layout=14")).openConnection();
        h.setConnectTimeout(2500);
        h.setReadTimeout(6000);
        h.setInstanceFollowRedirects(false);
        try {
            if (pairing) {
                h.setDoOutput(true);
                h.setRequestProperty("Content-Type","application/json");
                try(OutputStream o = h.getOutputStream()) {
                    o.write(new JSONObject().put("code",code).toString().getBytes(StandardCharsets.UTF_8));
                }
            } else h.setRequestProperty("Authorization","Bearer "+key);
            if(h.getResponseCode()==401) return null;
            if(h.getResponseCode()!=200) throw new IOException();
            try(BufferedReader b = new BufferedReader(new InputStreamReader(h.getInputStream(), StandardCharsets.UTF_8))) {
                return new JSONObject(b.readLine());
            }
        } finally { h.disconnect(); }
    }
    static boolean refresh(Context c) {
        SharedPreferences p = prefs(c);
        String key = p.getString("key","");
        String message = "Open Maces Widgets to connect";
        JSONObject data = null;
        if(!key.isEmpty()) {
            try {
                data = request(null,key);
                if(data==null) p.edit().clear().apply();
                else p.edit().putString("theme",data.optString("theme","blue")).apply();
            } catch(Exception e) { message = "Update unavailable"; }
        }
        Maces.show(c,data,message);
        return data!=null;
    }
}
