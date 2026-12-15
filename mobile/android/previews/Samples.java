package app.maces.widgets;

import java.util.Locale;

// Render the same layout as the phone, using only labelled samples.
class Samples extends Face {
    static String color(int value){return String.format("#%06x",value&0xffffff);}
    void box(float x,float y,float w,float h,float r,int c){
        System.out.printf("<rect x='%f' y='%f' width='%f' height='%f' rx='%f' fill='%s'/>",x,y,w,h,r,color(c));
    }
    void text(String label,float x,float y,float size,float width,boolean right,boolean bold,int c){
        System.out.printf("<text x='%f' y='%f' font-family='Arial,sans-serif' font-size='%f' font-weight='%s' text-anchor='%s' fill='%s'>%s</text>",x,y,size,bold?"700":"400",right?"end":"start",color(c),label.replace("&","&amp;"));
    }
    int n;
    void trace(float[] p,float bottom,int c){
        StringBuilder line=new StringBuilder();
        for(int i=0;i<p.length;i+=2)line.append(i==0?"M":"L").append(p[i]).append(" ").append(p[i+1]);
        String id="fade"+n++;
        System.out.printf("<linearGradient id='%s' x2='0' y2='1'><stop stop-color='%s' stop-opacity='.28'/><stop offset='1' stop-color='%s' stop-opacity='0'/></linearGradient>",id,color(c),color(c));
        System.out.printf("<path d='%s L%f %f H%f Z' fill='url(#%s)'/><path d='%s' stroke='%s' stroke-linejoin='round' stroke-width='1.8' fill='none'/><circle cx='%f' cy='%f' r='2.8' fill='%s'/>",line,p[p.length-2],bottom,p[0],id,line,color(c),p[p.length-2],p[p.length-1],color(c));
    }
    public static void main(String[] args){
        Locale.setDefault(Locale.US);
        int style=Integer.parseInt(args[0]);
        Data d=sample(args[1]);
        System.out.printf("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 %d %d' width='%d' height='%d'>",WIDTH[style],HEIGHT[style],WIDTH[style],HEIGHT[style]);
        new Samples().draw(d,style,0,WIDTH[style],HEIGHT[style]);
        System.out.println("</svg>");
    }
}
