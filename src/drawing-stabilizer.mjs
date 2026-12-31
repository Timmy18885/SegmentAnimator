/** What stands between the pen and the brush: the stabilizer, then the curve through its points.
 *
 * Samples are `{x, y, pressure, tiltX, tiltY, twist, time}` with `time` in milliseconds, in any one coordinate space.
 *
 * The average mode follows Clip Studio Paint's stabilization, measured on a recording of it: the brush is where the pen
 * was on average over a window of time. The window grows with the stroke, up to half of what it has lasted, so a line
 * starts under the pen and only then falls behind; when the pen rests the line catches up, and when it lifts the line
 * runs on to it at once, thinning out. The other mode pulls the brush on a string. */
const KEYS=['x','y','pressure','tiltX','tiltY','twist'];
/** Milliseconds the average covers at 100 %. */
export const FULL_WINDOW=700;
/** Length of the string at 100 %, in screen pixels. */
const FULL_STRING=160;
/** Milliseconds between the points of the run to the pen when it lifts. */
const RELEASE_STEP=6;
export const stabilizerWindow=amount=>FULL_WINDOW*Math.max(0,Math.min(1,amount))**1.5;

export class Stabilizer{
  /** `amount` 0 to 1; `unit`: length of a screen pixel in the samples' space; `emit(sample)` receives the points. */
  constructor({amount=0,mode='average',unit=1,emit}){
    Object.assign(this,{emit,string:mode==='string'});
    this.window=this.string?0:stabilizerWindow(amount);this.length=this.string?FULL_STRING*amount**1.5*unit:0;
    this.near=.25*unit;
    // Each point of the path with the integral of every value up to it.
    this.path=[];this.head=0;this.at=null;this.last=null;
  }
  get active(){return this.window>0||this.length>0;}
  push(sample){
    const previous=this.last,time=previous?Math.max(sample.time,previous.time+.01):sample.time;
    const s=this.last={...sample,time};
    if(!previous){this.start=time;if(this.window)this.path.push({...s,sums:KEYS.map(()=>0)});this.at=s;this.emit(s);return;}
    if(this.length){
      const dx=s.x-this.at.x,dy=s.y-this.at.y,distance=Math.hypot(dx,dy);
      if(distance<=this.length)return;
      const k=1-this.length/distance;this.at={...s,x:this.at.x+dx*k,y:this.at.y+dy*k};this.emit(this.at);return;
    }
    if(!this.window){this.at=s;this.emit(s);return;}
    const from=this.path.at(-1),dt=time-from.time;
    this.path.push({...s,sums:KEYS.map((key,i)=>from.sums[i]+(from[key]+s[key])/2*dt)});
    this.follow(time);
  }
  /** Lets time pass for a resting pen; whether the line still has some way to go. */
  rest(time){
    if(!this.window||!this.last)return false;
    if(time>this.last.time+4&&this.behind())this.push({...this.last,time});
    return this.behind();
  }
  behind(){return Math.hypot(this.last.x-this.at.x,this.last.y-this.at.y)>this.near;}
  /** Where the path was at `time`: its values and their integrals. */
  look(time){
    while(this.head<this.path.length-2&&this.path[this.head+1].time<=time)this.head++;
    const a=this.path[this.head],b=this.path[Math.min(this.head+1,this.path.length-1)],dt=time-a.time,span=b.time-a.time;
    if(dt<=0||!span)return a.sums;
    const k=dt/span;
    return KEYS.map((key,i)=>a.sums[i]+(a[key]+(b[key]-a[key])*k/2)*dt);
  }
  /** The average over the last `width` milliseconds before `time`, the path's end. */
  average(width,time){
    const now=this.path.at(-1);
    if(width<=.01)return {...now};
    const from=this.look(time-width),out={time};
    KEYS.forEach((key,i)=>{out[key]=(now.sums[i]-from[i])/width;});
    return out;
  }
  follow(time){
    this.width=Math.min(this.window,(time-this.start)/2);this.at=this.average(this.width,time);this.emit(this.at);
    if(this.head>2048){this.path.splice(0,this.head);this.head=0;}
  }
  /** The pen lifts: the line reaches it. */
  finish(){
    if(!this.window||!this.last||this.path.length<2||!this.behind())return;
    const end=this.path.at(-1),width=this.width,steps=Math.max(4,Math.min(64,Math.ceil(width/RELEASE_STEP)));
    for(let i=1;i<=steps;i++){
      const left=1-i/steps,p=this.average(width*left,end.time);
      this.at={...p,pressure:p.pressure*left,time:end.time+i*RELEASE_STEP};this.emit(this.at);
    }
  }
}

/** Numbers in a packed event (`EVENT_FLOATS` in the engine's stroke.rs): kind, x, y, pressure, tilt x, tilt y, seconds,
 * barrel rotation. Kind 1 puts the pen down, 0 moves it and 2 lifts it. */
export const EVENT=8;
/** Turns samples in a cel's pixels into the engine's events, along quadratic curves through the points halfway between
 * them, cut at least every `step` pixels, so that a fast stroke has no corners. */
export class StrokePath{
  constructor({step=24}={}){this.step=step;this.events=[];this.previous=null;this.middle=null;}
  push(kind,p,seconds){this.events.push(kind,p.x,p.y,p.pressure,p.tiltX,p.tiltY,seconds,p.twist);}
  sample(p){
    const a=this.previous;this.previous=p;
    if(!a){this.push(1,p,.001);this.middle=p;return;}
    const m={time:(a.time+p.time)/2};for(const key of KEYS)m[key]=(a[key]+p[key])/2;
    this.curve(this.middle,a,m);this.middle=m;
  }
  curve(from,control,to){
    const length=Math.hypot(control.x-from.x,control.y-from.y)+Math.hypot(to.x-control.x,to.y-control.y),n=Math.max(1,Math.min(512,Math.ceil(length/this.step)));
    const seconds=Math.max(.0001,(to.time-from.time)/1000/n),p={};
    for(let i=1;i<=n;i++){
      const t=i/n,u=1-t;
      p.x=u*u*from.x+2*u*t*control.x+t*t*to.x;p.y=u*u*from.y+2*u*t*control.y+t*t*to.y;
      for(const key of ['pressure','tiltX','tiltY','twist'])p[key]=from[key]+(to[key]-from[key])*t;
      this.push(0,p,seconds);
    }
  }
  /** The pen lifts where it was last. */
  finish(){
    const p=this.previous;if(!p)return;
    if(this.middle!==p)this.curve(this.middle,p,p);
    this.push(2,{...p,pressure:0},.016);
  }
  /** Up to `count` events waiting, taken as one packed array. */
  take(count=Infinity){return Float64Array.from(this.events.splice(0,count*EVENT));}
  get waiting(){return this.events.length/EVENT;}
}
