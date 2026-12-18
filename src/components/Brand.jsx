import React from 'react';

export function BrandMark({className=''}) {
  return <span className={'brand-mark '+className}><picture><source type="image/webp" srcSet="/brand/wimblo-gather-48.webp 48w, /brand/wimblo-gather-128.webp 128w, /brand/wimblo-gather-320.webp 320w" sizes="44px"/><img src="/brand/wimblo-gather-32.png" width="44" height="44" alt="" aria-hidden="true"/></picture></span>;
}

export default function Brand() {
  return <><BrandMark/><span className="brand-name">wimblo</span></>;
}
