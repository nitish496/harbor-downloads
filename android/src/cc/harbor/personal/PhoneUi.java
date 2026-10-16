package cc.harbor.personal;
import android.content.Context;
import android.graphics.*;
import android.graphics.drawable.*;
import android.content.res.ColorStateList;
import android.view.View;
public final class PhoneUi {
 public static final int BG=0xfffaf9f6,SURFACE=0xffffffff,INK=0xff1a1c1a,MUTED=0xff474554,ACCENT=0xff4536bd,SOFT=0xffeeebff,LINE=0xffe9e8e5,SUCCESS=0xff26734d,DANGER=0xffb42336,INPUT=0xfff4f3f0;
 public static int dp(Context c,int v){return Math.round(v*c.getResources().getDisplayMetrics().density);}
 public static GradientDrawable surface(Context c,int color,int radius){GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(c,radius));return d;}
 public static android.graphics.drawable.Drawable touch(Context c,int color,int radius){return new RippleDrawable(ColorStateList.valueOf(0x224536bd),surface(c,color,radius),null);}
 public static final class Icon extends View {
  private final int kind,color;private final Paint p=new Paint(3);
  public Icon(Context c,int kind,int color){super(c);this.kind=kind;this.color=color;setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);}
  @Override protected void onDraw(Canvas raw){super.onDraw(raw);Canvas c=raw;c.save();c.scale(getWidth()/24f,getHeight()/24f);p.setColor(color);p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(1.7f);p.setStrokeCap(Paint.Cap.ROUND);p.setStrokeJoin(Paint.Join.ROUND);
   if(kind==0){c.drawRoundRect(3,3,10,10,1,1,p);c.drawRoundRect(14,3,21,10,1,1,p);c.drawRoundRect(3,14,10,21,1,1,p);c.drawRoundRect(14,14,21,21,1,1,p);}
   else if(kind==1){c.drawLine(12,3,12,16,p);c.drawLine(7,11,12,16,p);c.drawLine(17,11,12,16,p);c.drawLine(4,20,20,20,p);}
   else if(kind==2){Path f=new Path();f.moveTo(3,7);f.lineTo(3,20);f.lineTo(21,20);f.lineTo(21,7);f.lineTo(11,7);f.lineTo(8,4);f.lineTo(3,4);f.close();c.drawPath(f,p);}
   else{c.drawCircle(12,12,6.5f,p);c.drawCircle(12,12,2.5f,p);for(int a=0;a<8;a++){double r=a*Math.PI/4;c.drawLine(12+(float)Math.cos(r)*7,12+(float)Math.sin(r)*7,12+(float)Math.cos(r)*9,12+(float)Math.sin(r)*9,p);}}
   c.restore();
  }
 }
}
