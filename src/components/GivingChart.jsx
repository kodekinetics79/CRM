import {useMemo,useState,useRef,useEffect} from 'react';
import {ArrowUpRight} from 'lucide-react';
import {money,moneyCompact} from '../lib';

// Flat monthly bar chart. Bars are focusable so keyboard and touch users can inspect a
// month without a second control; the inspector below always shows the exact saved amount.
export default function GivingChart({months,schoolYear,onInspect}){
 const [range,setRange]=useState(6);const [selected,setSelected]=useState(null);
 const plot=useRef(null);const [plotWidth,setPlotWidth]=useState(620);
 useEffect(()=>{const node=plot.current;if(!node)return;const observer=new ResizeObserver(([entry])=>setPlotWidth(Math.max(280,Math.round(entry.contentRect.width))));observer.observe(node);return()=>observer.disconnect();},[]);
 const visible=months.slice(0,range);
 const active=visible.find(m=>m.prefix===selected)||visible.filter(m=>m.amount>0).at(-1)||visible[0];
 const max=Math.max(...visible.map(m=>m.amount),100);
 const total=visible.reduce((n,m)=>n+m.amount,0);
 const description=useMemo(()=>visible.map(m=>`${m.label}: ${money(m.amount)}, ${m.count} monetary gifts`).join('; '),[visible]);
 const chartWidth=range===12?Math.max(620,plotWidth):plotWidth;
 const baseline=212,plotHeight=170,left=chartWidth<400?52:64,right=chartWidth-12;
 const step=(right-left)/visible.length,barWidth=Math.min(range===6?44:24,step*.55);
 const select=m=>setSelected(m.prefix);
 return <section className="panel giving-panel">
  <div className="section-title">
   <div><h2>Giving by month</h2><p className="subtle">Monetary contributions · {schoolYear} · {moneyCompact(total)} in view</p></div>
   <div className="chart-view-controls"><select aria-label="Giving chart period" value={range} onChange={e=>{setRange(Number(e.target.value));setSelected(null);}}><option value={6}>First six months</option><option value={12}>Full school year</option></select></div>
  </div>
  <div className="chart-scene">
   <div ref={plot} className="chart-plot">
    <svg className="giving-chart" style={{width:chartWidth}} viewBox={`0 0 ${chartWidth} 240`} role="group" aria-label={description}>
     {[0,.5,1].map(ratio=>{const y=baseline-ratio*plotHeight;return <g key={ratio}><text x={left-12} y={y+4} textAnchor="end" className="chart-axis-text">{moneyCompact(max*ratio)}</text><line x1={left} x2={right} y1={y} y2={y} className={ratio?'chart-gridline':'chart-baseline'}/></g>;})}
     {visible.map((m,i)=>{
      const h=m.amount/max*plotHeight,x=left+i*step+(step-barWidth)/2,y=baseline-h,isActive=active.prefix===m.prefix;
      return <g key={m.prefix} className={'chart-bar'+(isActive?' is-selected':'')}>
       <g className="chart-bar-control" role="button" tabIndex={0} aria-pressed={isActive} aria-label={`${m.label} ${m.prefix.slice(0,4)}: ${money(m.amount)}, ${m.count} monetary gifts`} onPointerEnter={()=>select(m)} onFocus={()=>select(m)} onClick={()=>select(m)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(m);}}}>
        <rect className="chart-bar-hit" x={left+i*step} y={baseline-plotHeight} width={step} height={plotHeight+26}/>
        {m.amount>0&&<rect className="chart-bar-fill" x={x} y={y} width={barWidth} height={h} rx="2"/>}
       </g>
       <g aria-hidden="true" pointerEvents="none">
        {m.amount>0?(isActive&&<text x={x+barWidth/2} y={y-8} textAnchor="middle" className="chart-value-text">{moneyCompact(m.amount)}</text>):<text x={x+barWidth/2} y={baseline-8} textAnchor="middle" className="chart-zero-text">—</text>}
        <text x={x+barWidth/2} y={baseline+20} textAnchor="middle" className="chart-month-text">{m.label}</text>
       </g>
      </g>;
     })}
    </svg>
   </div>
   {range===12&&plotWidth<620&&<p className="chart-scroll-hint">Scroll the chart to compare all twelve months.</p>}
   <div className="chart-inspector" aria-live="polite">
    <div><span>{active.label} {active.prefix.slice(0,4)}</span><strong>{money(active.amount)}</strong><small>{active.count} monetary gifts · {active.donors} donors</small></div>
    <button type="button" className="btn btn-secondary" onClick={()=>onInspect(active)} disabled={!active.count}>Explore gifts<ArrowUpRight size={15}/></button>
   </div>
  </div>
  <p className="table-note">Fees, in-kind support and voided gifts are excluded from this chart.</p>
 </section>;
}
