// WCAG 2.1.1 / 2.1.3: a region that scrolls must be reachable by keyboard. Wrapping ~95 tables by hand
// would add a tab stop to tables that never overflow, so this makes a wrapper focusable only while its
// content is actually wider or taller than it is, and names it for screen readers.
const SELECTOR='.table-wrap';

function nameFor(node){
 const own=node.querySelector('caption')?.textContent?.trim();
 if(own)return own;
 for(let el=node.previousElementSibling;el;el=el.previousElementSibling){
  const heading=el.matches('h1,h2,h3,h4')?el:el.querySelector('h1,h2,h3,h4');
  if(heading?.textContent?.trim())return heading.textContent.trim();
 }
 const section=node.closest('section[aria-label],section[aria-labelledby]');
 if(section?.getAttribute('aria-label'))return section.getAttribute('aria-label');
 return 'Table';
}

function sync(node){
 const overflows=node.scrollWidth>node.clientWidth+1||node.scrollHeight>node.clientHeight+1;
 if(overflows){
  node.tabIndex=0;node.setAttribute('role','region');node.setAttribute('aria-label',nameFor(node)+', scrollable');
 }else if(node.dataset.a11yScroll){
  node.removeAttribute('tabindex');node.removeAttribute('role');node.removeAttribute('aria-label');
 }
 if(overflows)node.dataset.a11yScroll='1';else delete node.dataset.a11yScroll;
}

export function watchScrollableRegions(root=document.body){
 if(typeof ResizeObserver==='undefined'||typeof MutationObserver==='undefined')return()=>{};
 const seen=new WeakSet();
 const resize=new ResizeObserver(entries=>entries.forEach(e=>sync(e.target)));
 const attach=node=>{if(seen.has(node))return;seen.add(node);resize.observe(node);const table=node.firstElementChild;if(table)resize.observe(table);sync(node);};
 const scan=()=>root.querySelectorAll(SELECTOR).forEach(attach);
 const mutations=new MutationObserver(scan);
 mutations.observe(root,{childList:true,subtree:true});
 scan();
 return()=>{resize.disconnect();mutations.disconnect();};
}
