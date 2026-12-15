package app.maces.widgets;

import android.graphics.*;
import android.text.TextPaint;
import android.text.TextUtils;

final class AndroidFace extends Face {
    final Bitmap bitmap;
    private final Canvas canvas;
    private final TextPaint pen=new TextPaint(Paint.ANTI_ALIAS_FLAG);
    private final StringBuilder spoken=new StringBuilder();
    AndroidFace(int w,int h,float density) {
        // Limit binder payload, even on tablets and very dense devices.
        float scale=Math.min(density,(float)Math.sqrt(300000.0/(w*h)));
        bitmap=Bitmap.createBitmap(Math.round(w*scale),Math.round(h*scale),Bitmap.Config.ARGB_8888);
        canvas=new Canvas(bitmap); canvas.scale(scale,scale);
    }
    @Override void portrait(Item item,float x,float y){
        if(!(item.photo instanceof Bitmap)){super.portrait(item,x,y);return;}
        Bitmap b=(Bitmap)item.photo;
        int half=Math.min(b.getWidth(),b.getHeight())/2,cx=b.getWidth()/2,cy=b.getHeight()/2;
        canvas.save();
        Path mask=new Path();mask.addCircle(x+12,y,12,Path.Direction.CW);canvas.clipPath(mask);
        canvas.drawBitmap(b,new Rect(cx-half,cy-half,cx+half,cy+half),new RectF(x,y-12,x+24,y+12),new Paint(Paint.FILTER_BITMAP_FLAG));
        canvas.restore();
    }
    String description(){return spoken.toString();}
    void box(float x,float y,float width,float height,float radius,int color){
        pen.setStyle(Paint.Style.FILL); pen.setColor(color);
        canvas.drawRoundRect(x,y,x+width,y+height,radius,radius,pen);
    }
    void text(String value,float x,float y,float size,float width,boolean right,boolean bold,int color){
        spoken.append(value).append(", ");
        pen.setStyle(Paint.Style.FILL); pen.setColor(color);
        pen.setTypeface(bold?Typeface.DEFAULT_BOLD:Typeface.DEFAULT);
        pen.setTextSize(size);
        pen.setTextAlign(right?Paint.Align.RIGHT:Paint.Align.LEFT);
        if(pen.measureText(value)>width) pen.setTextSize(Math.max(10,size*width/pen.measureText(value)));
        canvas.drawText(TextUtils.ellipsize(value,pen,width,TextUtils.TruncateAt.END).toString(),x,y,pen);
    }
    void trace(float[] xy,float bottom,int color){
        Path path=new Path();
        float top=bottom-1;
        for(int i=0;i<xy.length;i+=2){
            if(i==0) path.moveTo(xy[i],xy[i+1]); else path.lineTo(xy[i],xy[i+1]);
            top=Math.min(top,xy[i+1]);
        }
        float x=xy[xy.length-2],y=xy[xy.length-1];
        Path area=new Path(path); area.lineTo(x,bottom); area.lineTo(xy[0],bottom); area.close();
        pen.setStyle(Paint.Style.FILL);
        pen.setShader(new LinearGradient(0,top,0,bottom,(color&0xffffff)|0x47000000,color&0xffffff,Shader.TileMode.CLAMP));
        canvas.drawPath(area,pen); pen.setShader(null);
        pen.setColor(color); pen.setStyle(Paint.Style.STROKE); pen.setStrokeWidth(1.8f);
        pen.setStrokeJoin(Paint.Join.ROUND); canvas.drawPath(path,pen);
        pen.setStyle(Paint.Style.FILL); canvas.drawCircle(x,y,2.8f,pen);
    }
}
