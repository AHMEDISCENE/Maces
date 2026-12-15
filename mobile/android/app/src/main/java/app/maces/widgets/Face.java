package app.maces.widgets;

/** Shared geometry for native cards and their labelled, offline picker samples. */
abstract class Face {
    static final String[] NAMES = {"Overview","Portfolio","Spotlight","Charts","Watchlist","Chat calls","Price alerts","Chats"};
    static final int[] WIDTH = {332,160,332,332,332,332,332,332};
    static final int[] HEIGHT = {244,160,160,184,166,210,180,280};
    static class Item {
        String source="",original="",originalSource="",calls="",portfolio="";
        double[] originalLine,callLine,portfolioLine;
        void select(String mode){
            source=mode.isEmpty()?originalSource:mode;
            change=mode.isEmpty()?original:mode.equals("portfolio")?portfolio:calls;
            line=mode.isEmpty()?originalLine:mode.equals("portfolio")?portfolioLine:callLine;
            if(change.isEmpty()){source="";change="—";}
        }
        Object photo; String image=""; String[] rotation={};
        String name, price, change, period, address;
        double[] line;
        Item(String name,String price,String change,String period,String address,double[] line) {
            this.name=name; this.price=price; this.change=change; this.period=period; this.address=address; this.line=line;
        }
    }
    static class Data {
        String mode="",theme="blue", stamp="", frame="1D", total="", move="", amount="", error="";
        String emptyCalls="Choose chats in Maces", emptyCoins="Pin tokens in Maces";
        Item[] coins={}, calls={}, trends={}, alerts={}, chats={};
        String emptyAlerts="Enable alerts in Maces";
        boolean demo;
    }
    int ink,muted,accent,tint,edge,paper,up,down;
    // Coordinates are density-independent. Text is fitted to its allotted width.
    abstract void box(float x,float y,float w,float h,float radius,int color);
    abstract void text(String label,float x,float baseline,float size,float maxWidth,boolean right,boolean bold,int color);
    abstract void trace(float[] xy,float bottom,int color);
    void portrait(Item item,float x,float y){
        box(x,y-12,24,24,12,tint);
        String label=item.name.isEmpty()?"?":item.name.substring(0,item.name.offsetByCodePoints(0,1));
        text(label,x+8,y+4,11,14,false,true,accent);
    }
    void title(String label,float x,float y,float max) { text(label,x,y,12,max,false,true,ink); }
    void end(String label,float x,float y,float max,int color) { text(label,x,y,12,max,true,true,color); }
    int sign(String n) { return n.startsWith("+")?up:n.startsWith("-")?down:muted; }
    void chart(Item item,float x,float y,float w,float h,int color) {
        double[] a=item.line;
        if(a==null || a.length<2) { text("No history",x,y+h/2+3,10,w,false,false,muted);return; }
        double lo=a[0],hi=a[0];
        for(double n:a){lo=Math.min(lo,n);hi=Math.max(hi,n);}
        float[] xy=new float[a.length*2];
        for(int i=0;i<a.length;i++){
            xy[2*i]=x+w*i/(a.length-1);
            xy[2*i+1]=y+h*(hi==lo?.5f:(float)((hi-a[i])/(hi-lo)));
        }
        trace(xy,y+h+5,color);
    }
    static Data sample(String theme){
        Data d=new Data(); d.demo=true; d.theme=theme;
        d.total="$8,462.10"; d.move="+4.28%"; d.amount="+$347.32";
        d.coins=new Item[]{
            new Item("SOL","$142.36","+4.28%","+4.28%","",new double[]{8,9,8,10,12,11,13,12,11,12,8,10,9,12,12,14,17,15,16,14,15,14,17,18,17,20,19,21,18,17,19,18,21,22,21,25}),
            new Item("JUP","$0.842","-1.26%","-1.26%","",new double[]{17,19,17,16,17,12,13,11,15,14,16,12,11,8,10,8,9,6,5,7,6,8,7}),
            new Item("BONK","$0.000021","+8.10%","+8.10%","",new double[]{3,5,6,4,3,6,5,6,8,6,8,11,9,10,8,13,12,15,11,14,13,17,18})};
        d.trends=new Item[]{d.coins[2],d.coins[0]};
        d.calls=new Item[]{new Item("SOL","09:16","Long","","",null),new Item("JUP","08:42","Short","","",null)};
        d.calls=new Item[]{new Item("Ahmed","SOL  +8.2%","+12.8%","","1",d.coins[0].line),
            new Item("Jedaya","JUP  −4.6%","-4.6%","","2",d.coins[1].line),new Item("Onchain","BONK  +8%","+8.1%","","3",d.coins[2].line)};
        d.chats=d.calls;
        d.alerts=new Item[]{new Item("SOL","$142.36","↑ $155","","",null),new Item("JUP","$0.842","±10%","","",null),new Item("BONK","$0.000021","↓ $0.000018","","",null)};
        return d;
    }
    void draw(Data d,int style,int focus,float w,float h) {
        boolean night="night".equals(d.theme), green="pistachio".equals(d.theme);
        ink=night?0xFFEFF4FB:green?0xFF232B21:0xFF173B56;
        muted=night?0xFFB2C5DF:green?0xFF53634B:0xFF536A7B;
        paper=night?0xFF14213A:green?0xFFFAFBF6:0xFFFAFCFF;
        edge=night?0xFF293B59:green?0xFFDFE8D5:0xFFDCE8F0;
        tint=night?0xFF263B5C:green?0xFFE1F0D0:0xFFDDF1F4;
        accent=night?0xFFA9C4ED:green?0xFF365F21:0xFF155B77;
        up=night?0xFF72E1C0:green?0xFF366B22:0xFF047265;
        down=night?0xFFFFAFA5:0xFFAF423D;
        box(0,0,w,h,22,paper);
        float left=15,right=w-left;
        boolean chart=style==2||style==3;
        String label=style==2 && d.coins.length>0 ? d.coins[focus].name : NAMES[style];
        // A three-stroke market mark, aligned with the label.
        for(int i=0;i<3;i++) box(left+i*5,26-new int[]{7,13,10}[i],3,new int[]{7,13,10}[i],1.5f,accent);
        title(label,34,24,w-94);
        if(style!=1){
            String tag=chart?d.frame:style==6?Integer.toString(d.alerts.length):style==5||style==7?(d.mode.equals("portfolio")?"Port":d.mode.equals("calls")?"Call":"Auto"):"24H";
            box(right-40,10,40,19,9.5f,tint);
            text(tag,right-8,23,10,25,true,true,accent);
        }
        String stamp=d.demo?"Sample":d.stamp;
        text(stamp,left,h-11,10,w-75,false,false,muted);
        end(w<200?"CG":"CoinGecko",right,h-11,w<200?22:57,muted);
        if(!d.error.isEmpty()){ title(d.error,left,h/2+5,w-30);return; }
        if(style==1 || style==0){
            float y=style==1?h*.46f:59;
            if(d.total.isEmpty()) {
                title("Balance hidden",left,y,w-30);
                if(style==1) text("Manage in Maces",left,y+21,11,w-30,false,false,muted);
            } else {
                text(d.total,left,y,style==1?25:24,w-(style==1?30:125),false,true,ink);
                if(style==1){
                    text(d.amount,left,y+22,13,w-30,false,true,sign(d.amount));
                    text("24h   "+d.move,left,y+41,12,w-30,false,true,sign(d.move));
                } else end(d.move,right,y-3,92,sign(d.move));
            }
            if(style==1) return;
            box(left,73,w-30,1,0,edge);
            float col=(w-44)/2;
            for(int k=0;k<2;k++){
                float x=k==0?left:w/2+7;
                text(k==0?"TRENDING":"CHAT CALLS",x,95,10,col,false,true,muted);
                Item[] items=k==0?d.trends:d.calls;
                if(items.length==0) text(k==0?"No trends":d.emptyCalls,x,121,11,col,false,false,muted);
                for(int i=0;i<Math.min(2,items.length);i++){
                    Item item=items[i];float row=115+i*(h-137)/2;
                    title(item.name,x,row,col*.5f);
                    end(item.change,x+col,row,col*.48f,k==0?sign(item.change):accent);
                    text(item.price,x,row+15,11,col,false,false,muted);
                }
            }
            return;
        }
        Item[] entries=style==5?d.calls:style==6?d.alerts:style==7?d.chats:d.coins;
        if(entries.length==0){ title(style==5?d.emptyCalls:style==6?d.emptyAlerts:style==7?"Choose chats in Maces":d.emptyCoins,left,h/2+6,w-30);return; }
        if(style==2) {
            Item item=d.coins[focus];
            text(item.price,left,55,23,w-118,false,true,ink);
            end(item.period,right,53,80,sign(item.period));
            for(int i=0;i<3;i++) box(left,68+i*(h-103)/2,w-30,.6f,0,edge);
            chart(item,left,68,w-32,h-103,sign(item.period));
            return;
        }
        int count=style==6?Math.min(3,entries.length):entries.length;
        float stride=(h-60)/count;
        for(int i=0;i<count;i++){
            Item item=entries[i]; float cy=34+stride*(i+.5f);
            if(i>0) box(left,cy-stride/2,w-30,.7f,0,edge);
            if(style>=5){
                if(style==6&&!d.demo)continue;
                portrait(item,left,cy);
                if((style==5||style==7)&&!item.change.equals("—")&&!item.change.isEmpty()&&!item.address.isEmpty()){
                    try{
                        double change=Double.parseDouble(item.change.replace("%","").replace("−","-"));
                        boolean neutral=Math.abs(change)<=10;
                        double end=neutral?360:Math.min(360,Math.abs(change)*3.6);
                        int color=neutral?(night?0xffffbb65:0xffd37b13):change<0?down:up;
                        for(int degree=0;degree<360;degree+=2){
                            if(degree>end&&degree%12!=0)continue;
                            double theta=Math.toRadians(degree-90);
                            box(left+11.1f+14.6f*(float)Math.cos(theta),cy-.9f+14.6f*(float)Math.sin(theta),1.8f,1.8f,.9f,degree<=end?color:muted);
                        }
                    }catch(NumberFormatException ignored){}
                }
                if(style==6){
                    title(item.name,left+33,cy-1,(w-66)*.48f);
                    text(item.price,left+33,cy+12,11,(w-66)*.48f,false,false,muted);
                    end(item.change,right,cy+4,(w-66)*.49f,accent);
                } else {
                    float width=(w-65)*.41f;
                    title(item.name,left+34,cy-2,width);
                    if(d.demo||item.rotation.length==0) text(item.price,left+34,cy+12,10,width,false,true,muted);
                    if(item.line!=null && item.line.length>1)
                        chart(item,left+38+width,cy-8,w-133-width,16,sign(item.change));
                    if(!item.change.equals("—")){
                        end(item.change,right,cy-1,62,sign(item.change));
                        text(item.source.equals("portfolio")?"Portfolio":"Calls",right,cy+11,10,60,true,false,muted);
                    }
                }
            } else if(style==3) {
                title(item.name,left,cy-1,75);
                text(item.price,left,cy+13,11,82,false,false,muted);
                chart(item,left+91,cy-10,w-198,20,sign(item.period));
                end(item.period,right,cy+5,66,sign(item.period));
            } else {
                portrait(item,left,cy);
                title(item.name,left+30,cy+4,(w-60)*.31f);
                text(item.price,w*.69f,cy+4,12,(w-60)*.36f,true,false,ink);
                end(item.change,right,cy+4,w*.26f,style==5?accent:sign(item.change));
            }
        }
    }
}
