/* Gambit. The board, pieces and brand are all drawn on the same 64-unit grid. */
const shape = {
  p: (a,b,c)=>'<path d="M25.7 27.8a10.9 10.9 0 1 1 12.6 0l5.4 2.7v4.1H20.3v-4.1z"/><path d="M26.9 34.6c-.5 13.1-13.1 10.2-13.1 21.1h36.4c0-10.9-12.6-8-13.1-21.1z"/><path '+b+' d="M22 52h20M25 32.6h14"/><path '+c+' d="M25.4 19.7a7 7 0 0 1 5.4-7"/>',
  r: (a,b,c)=>'<path d="M19 49.9l3-28h20l3 28z"/><path d="M12.3 8.2h8.4v6.9h6.8V8.2h9v6.9h6.8V8.2h8.4v12L45 25H19l-6.7-4.8z"/><path '+b+' d="M16.2 20.1h31.6M22.7 28h18.6"/><path '+c+' d="M24.8 30.9l-1.6 12.2"/><path d="M16 46h32v5.6H16z"/><path d="M14.4 50.6h35.2l3 6.2H11.4z"/><path '+b+' d="M17.8 50.5h28.4"/>',
  n: (a,b,c)=>'<path d="M23 11.8 19.2 5c7.5 1 11.8 4.4 14.4 6.7C52.6 14.1 55.7 36.3 52 52H16.6c-.6-8.4 5.6-12.1 12.7-16.6 4.5-2.9 5.5-6.9 5.5-9.6-2.1 5.1-7.8 5.5-13.6 7.7l-4.4 4.9-6.3-1.8L7.6 31 18 16.7l2.9-3.2-1.7-7.7z"/><path '+c+' d="M34.6 15.5C46 20 49.1 31.7 47 44.2"/><path '+b+' d="M21 48.2c1.8-7.2 14-7.1 16.7-18.9M13 34.1l2.2-1.5"/><path '+a+' d="M20 22.3c-.3-3.6 2.2-5.5 5.7-4.6-.4 3.6-2.8 5.5-5.7 4.6Z"/><path d="M18.4 48.1h30.3q4 0 5.1 8.4H13.2q.6-8.4 5.2-8.4z"/><path '+b+' d="M19.4 51h27"/>',
  b: (a,b,c)=>'<circle cx="32" cy="9" r="4.4"/><path d="M21.4 39.7C10.7 28.3 24.3 16.5 32 12q5.4 3.5 7.6 6.4L31 29l3.3 2.7 8.2-10.3q8 10.1-.1 18.3Z"/><path '+c+' d="M22 29.2q.7-4.8 7.3-10.5"/><path d="M22.7 42.8c-.8 7.4-9.5 5-14.4 11.1 7.5-.4 12.8 4.1 23.7.1 10.9 4 16.2-.5 23.7-.1-4.9-6.1-13.6-3.7-14.4-11.1Z"/><path d="M19.6 38.8h24.8l1.4 5H18.2z"/><path '+b+' d="M23 41.1h18M17.6 51.6q7.6.7 14.4-1.9 6.8 2.6 14.4 1.9"/>',
  q: (a,b,c)=>'<path d="m12.4 23.2 10 5.5 9.5-12.5 9.6 12.5 10-5.5-5.7 21.4L43 50H21l-2.8-5.4z"/><path d="M18.7 43.4C18 34 12.6 27 8.4 19.2l13.7 8.3.5-13.7 9.4 12.1 9.4-12.1.5 13.7 13.7-8.3C51.4 27 46 34 45.3 43.4Z"/>'+[[8,18.5],[22.1,12.5],[32,8.4],[41.9,12.5],[56,18.5]].map(([x,y])=>'<circle cx="'+x+'" cy="'+y+'" r="3.7"/>').join('')+'<path '+b+' d="M20 40.4q12-4 24 0M20.2 45.5q11.8-3.2 23.6 0"/><path d="M19.6 49q12.4-4.5 24.8 0l4.1 7.4h-33z"/><path '+b+' d="M21 51.7q11-3 22 0"/><path '+c+' d="m19.5 31.3 2.8 5.1"/>',
  k: (a,b,c)=>'<path d="M29 18.1v-5.3h-6.1V7.5H29V2.8h6v4.7h6.1v5.3H35v5.3z"/><path d="M32 38.6C15.7 23 25 17.4 32 17.4S48.3 23 32 38.6z"/><path d="M18.1 43.5C-5.8 15.4 25.9 15.4 32 34.8 38.1 15.4 69.8 15.4 45.9 43.5L44 51H20z"/><path '+b+' d="M18.3 41.2q13.7-4.9 27.4 0M20 46q12-4.4 24 0M32 34v4.2"/><path '+c+' d="M15 27q-2.8 3.8 2.6 9.3"/><path d="M18.8 50.6q13.2-6.7 26.4 0l3 6.1H15.8z"/><path '+b+' d="M21 52.3q11-4 22 0"/>'
};
const symbols = ['w','b'].map(side=>Object.keys(shape).map(k=>{
  const light=side==='w', stroke=light?'#252932':'#15181f', line=light?'#454a53':'#b2bac6', shine=light?'#fff':'#818b9b';
  return '<symbol id="'+side+k+'" viewBox="0 0 64 64"><g fill="url(#'+side+'glaze)" stroke="'+stroke+'" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round">'+shape[k]('fill="'+(light?stroke:'#f1f2f7')+'" stroke="none"','fill="none" stroke="'+line+'" stroke-width="'+(light?1.6:1.45)+'"','fill="none" stroke="'+shine+'" stroke-width="2.8" opacity=".72"')+'</g></symbol>';
}).join('')).join('');
const knightMark='<path fill="currentColor" d="M17 5 36 12C52 18 57 35 53 50H42c8-11 5-26-6-31 11 12 5 28-3 31H12c.5-8 7-11 13-15 4.7-3.2 6.9-7 6.5-11-3.3 5.3-7.9 5.8-12.1 6.8l-6.2 6.3L5 31l14.2-17.2L17 5ZM20 22l6-2.9a5 5 0 0 0-6 2.9ZM10 54h43l3.5 6H7z" fill-rule="evenodd"/>';
const paths={
  gamepad:'M7.25 6.5h9.5c2.3 0 4 1.6 4.5 3.8l1 4.7c.6 2.7-2.4 4.6-4.4 2.8L15 15H9l-2.85 2.8c-2 1.8-5 0-4.4-2.8l1-4.7c.5-2.2 2.2-3.8 4.5-3.8ZM7.5 9.5v5M5 12h5M15.5 10.7h.01M18 13.2h.01',
  plus:'M12 5v14M5 12h14',
  settings:'M9.4 3.5 10 2h4l.6 1.5 2 1.2 1.6-.2 2.4 3.7-.9 1.5v2.6l.9 1.6-2.4 4-1.9-.2-1.8 1.1L14 21h-4l-.5-2.2-2-1.1-2 .2-2.2-4 .9-1.6V9.7l-.9-1.5 2.2-3.7 1.9.2z M15.4 11.5a3.4 3.4 0 1 0-6.8 0 3.4 3.4 0 0 0 6.8 0',
  keyboard:'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2zM5.6 9h.05M9.8 9h.05M14 9h.05M18.3 9h.05M5.6 12h.05M9.8 12h.05M14 12h.05M18.3 12h.05M8 15.5h8',
  pulse:'M1 12h5l3.5-9 5 18 3.2-9H23',
  photo:'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2zM3.4 17l5-5 4 4 3.8-4 4.5 4.7M15 8a1.6 1.6 0 1 1-3.2 0A1.6 1.6 0 0 1 15 8z',
  clip:'M8 5H6a2 2 0 0 0-2 2v12c0 1.1.9 2 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9.5 3h5A1.5 1.5 0 0 1 16 4.5v1A1.5 1.5 0 0 1 14.5 7h-5A1.5 1.5 0 0 1 8 5.5v-1A1.5 1.5 0 0 1 9.5 3zM9 12h6m-6 4h4',
  copy:'M11 8h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v9q0 1 1 1h2',
  down:'m6 9 6 6 6-6',
  back:'m15 5-7 7 7 7',
  next:'m9 5 7 7-7 7',
  start:'M5 5v14M19 5l-8 7 8 7',
  end:'M19 5v14M5 5l8 7-8 7',
  flip:'M4 9V7a2 2 0 0 1 2-2h13m-3-3 3 3-3 3M20 15v2a2 2 0 0 1-2 2H5m3 3-3-3 3-3',
  undo:'M9 5 4 10l5 5M4 10h10a5 5 0 0 1 0 10h-3',
  expand:'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  compress:'M4 9h5V4M15 4v5h5M20 15h-5v5M9 20v-5H4',
  upload:'M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3M12 15V3m-5 5 5-5 5 5',
  edit:'m15 5 4 4m-16 12 5.5-1.5L21 7a1.6 1.6 0 0 0 0-2.3L19.3 3a1.6 1.6 0 0 0-2.3 0L4.5 15.5z',
  x:'M6 6l12 12M6 18 18 6',
  check:'m4 12 5 5L20 6',
  code:'m7 7-5 5 5 5m10-10 5 5-5 5m-3.4-13L10 20',
  folder:'M3 17V6a2 2 0 0 1 2-2h5l2 3h7q2 0 2 2v2M3 19l2-8h17l-2 8q-.2 1-2 1H4q-1 0-1-1z',
  eraser:'m3 15 11-12 7 7-10 11H9l-6-6zm5-5 7 7m-5 4h11',
  chart:'M3.5 19h17m-16-4 5-6.5 4 3.5L20.5 4',
  clock:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0M12 6.5V12l3.5 2.5',
  grid:'M3 3h18v18H3zM9 3v18m6-18v18M3 9h18M3 15h18'
};
const icon = (k,size=20)=>'<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[k]+'"/></svg>';
const fig = (code, cls='')=>'<svg aria-hidden="true" viewBox="0 0 64 64" class="piece '+cls+'"><use href="#'+code+'"/></svg>';
document.getElementById('defs').innerHTML='<defs><linearGradient id="wglaze" x1="0%" y1="0%" x2="62%" y2="100%"><stop stop-color="#fff"/><stop offset=".7" stop-color="#fffef9"/><stop offset="1" stop-color="#dfe4e9"/></linearGradient><linearGradient id="bglaze" x1="0%" y1="0%" x2="64%" y2="100%"><stop stop-color="#535965"/><stop offset=".5" stop-color="#31363f"/><stop offset="1" stop-color="#20222a"/></linearGradient>'+symbols+'</defs>';
document.getElementById('logo').innerHTML=knightMark;
document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon,el.dataset.size||20));
document.getElementById('favicon').href='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" color="#ffbf44">'+knightMark+'</svg>');
