const $=s=>document.querySelector(s);
const SUPABASE_URL='https://ivaswprggznpmjlkcxbe.supabase.co';
const SUPABASE_KEY='sb_publishable_LE8l2w5uImD_hCoxicNMcw_QoOXZD7T';
const lsG=k=>{try{return localStorage.getItem(k)||''}catch(e){return ''}};
const lsS=(k,v)=>{try{v?localStorage.setItem(k,v):localStorage.removeItem(k)}catch(e){}};
const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let sess=lsG('frigo_sess'),online=true,famOpen=false;
if(!UUID_RE.test(sess)){sess='';lsS('frigo_sess','')}   // anciens codes (Firebase) : plus valides
let sb=null;
const RECOVERY=/type=recovery/.test(location.hash+location.search);
try{if(window.supabase)sb=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}})}catch(e){sb=null}
let me=null,meName='',fridges=[],members={},invites=[];
const nk=k=>String(k).replace(/[^A-Za-z0-9_-]/g,'').slice(0,40);
const DATE_RE=/^\d{4}-\d{2}-\d{2}$/;
const itemRow=(fid,i)=>({fridge_id:fid,id:Number(i.id),qty:Math.min(99,Math.max(1,Math.round(Number(i.qty))||1)),code:String(i.code||'').slice(0,40),name:String(i.name).slice(0,120),expiry_date:DATE_RE.test(String(i.date||''))?i.date:null});
const shopRow=(fid,e)=>({fridge_id:fid,id:String(e.id).slice(0,60),name:String(e.name).slice(0,80),code:e.code?String(e.code).replace(/\D/g,'').slice(0,40)||null:null,price_src:['auto','manual','none'].includes(e.priceSrc)?e.priceSrc:null,price_note:e.priceNote?String(e.priceNote).slice(0,160):null,price:(e.price===''||e.price==null||isNaN(Number(e.price)))?null:Number(e.price),checked:e.checked===true});
const shoppingDeleted=new Set();
const cloud={
  async addItems(list){
    const rows=list.map(i=>itemRow(sess,i));
    const {error}=await sb.from('frigo_items').upsert(rows,{onConflict:'fridge_id,id',ignoreDuplicates:true});
    if(error)throw error;
  },
  async setName(code,name){
    const k=nk(code);if(!k)return;
    const {error}=await sb.from('frigo_product_names').upsert({fridge_id:sess,code:k,name:String(name).slice(0,120)},{onConflict:'fridge_id,code'});
    if(error)throw error;
  },
  async removeItem(id,kind){
    const {error}=await sb.from('frigo_items').update({removed_kind:kind,removed_by:me.id,removed_at:new Date().toISOString()}).eq('fridge_id',sess).eq('id',id);
    if(error)throw error;
  },
  async consume(id,kind){
    const {error}=await sb.rpc('frigo_consume',{p_fridge:sess,p_id:id,p_kind:kind});
    if(error)throw error;
  },
  async updateItem(id,v){
    const {error}=await sb.from('frigo_items').update(v).eq('fridge_id',sess).eq('id',id).is('removed_kind',null);
    if(error)throw error;
  },
  async syncShopping(){
    const rows=shoppingList.map(e=>shopRow(sess,e));
    if(rows.length){const {error}=await sb.from('frigo_shopping').upsert(rows,{onConflict:'fridge_id,id'});if(error)throw error}
    if(shoppingDeleted.size){
      const ids=[...shoppingDeleted];
      const {error}=await sb.from('frigo_shopping').delete().eq('fridge_id',sess).in('id',ids);
      if(error)throw error;
      shoppingDeleted.clear();
    }
  },
  async addMeal(name){
    const {error}=await sb.from('frigo_meals').insert({fridge_id:sess,name:String(name).slice(0,120),day:localDateKey()});
    if(error)throw error;
  }
};
let items=[],hist={eaten:0,thrown:0},names={},done={},mealHistory=[],profile={appliances:[],otherAppliance:''},shoppingList=[],stream=null,timer=null;
let recipeCriteria={maxMinutes:null,difficulty:'any'},criteriaApplied=true;
function key(){return sess?'frigo_s_'+sess:'frigo'}
function loadCore(){try{const d=JSON.parse(lsG(key())||'{}');items=d.items||[];hist=d.hist||hist;names=d.names||{};done=d.done||{};mealHistory=Array.isArray(d.mealHistory)?d.mealHistory.filter(entry=>entry&&typeof entry.name==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(entry.date)):[];profile={appliances:Array.isArray(d.profile&&d.profile.appliances)?d.profile.appliances.filter(value=>['hob','oven','microwave','blender','airFryer','riceCooker','multiCooker','other'].includes(value)):[],otherAppliance:String(d.profile&&d.profile.otherAppliance||'').slice(0,60)};shoppingList=Array.isArray(d.shoppingList)?d.shoppingList.filter(entry=>entry&&typeof entry.name==='string').map(entry=>({id:String(entry.id||Date.now()),name:entry.name.slice(0,80),price:entry.price===''?'':String(Number(entry.price)||''),checked:entry.checked===true})):[]}catch(e){}}
const BK_KEY='frigo_backups';
function hashStr(s){let h=5381;for(let i=0;i<s.length;i++)h=((h<<5)+h+s.charCodeAt(i))|0;return String(h)}
function readBackups(){try{const l=JSON.parse(lsG(BK_KEY)||'[]');return Array.isArray(l)?l:[]}catch(e){return []}}
function takeBackup(reason,force){
  try{
    const its=items.map(i=>({id:Number(i.id),code:String(i.code||''),name:String(i.name),date:String(i.date||''),qty:Number(i.qty)||1}));
    const sh=shoppingList.map(e=>({id:String(e.id),name:String(e.name),price:e.price,checked:e.checked===true}));
    if(!its.length&&!sh.length)return;
    const sig=hashStr(JSON.stringify([its,sh]));
    const list=readBackups();
    if(list.length&&list[0].sig===sig)return;
    if(!force&&list.length&&Date.now()-list[0].t<10*60*1000)return;   // pas plus d'une copie auto toutes les 10 min
    list.unshift({t:Date.now(),sig,reason,fid:sess||'',items:its,shopping:sh});
    let keep=list.slice(0,25);
    for(;;){try{localStorage.setItem(BK_KEY,JSON.stringify(keep));break}catch(e){if(keep.length<=3)break;keep=keep.slice(0,Math.ceil(keep.length/2))}}
  }catch(e){}
}
function save(){lsS(key(),JSON.stringify({items,hist,names,done,mealHistory,profile,shoppingList}));lsS('frigo_profile',JSON.stringify(profile));takeBackup('auto')}
function applyStoredProfile(){
  try{
    const p=JSON.parse(lsG('frigo_profile')||'null');if(!p)return;
    const ok=['hob','oven','microwave','blender','airFryer','riceCooker','multiCooker','other'];
    profile={appliances:Array.isArray(p.appliances)?p.appliances.filter(v=>ok.includes(v)):[],otherAppliance:String(p.otherAppliance||'').slice(0,60)};
  }catch(e){}
}
function load(){loadCore();applyStoredProfile()}
const msg=t=>{$('#msg').textContent=t};
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const normalize=(s='')=>String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
const recipeCatalog=[
  {name:'Omelette aux légumes', ingredients:['oeuf','tomate','oignon','poivron','courgette','champignon','fromage','epinard']},
  {name:'Salade de riz', ingredients:['riz','tomate','concombre','avocat','maïs','oignon','poivron','oeuf']},
  {name:'Soupe de légumes', ingredients:['carotte','pommes de terre','poireau','oignon','courgette','légume','bouillon','poivron']},
  {name:'Pâtes au fromage', ingredients:['pates','fromage','oignon','champignon','poivron','tomate','basilic']},
  {name:'Wrap végétarien', ingredients:['wrap','tomate','salade','oignon','avocat','poivron','fromage','courgette']},
  {name:'Poêlée de pommes de terre', ingredients:['pommes de terre','oignon','poivron','champignon','courgette','fromage']},
  {name:'Salade verte', ingredients:['salade','tomate','concombre','oignon','avocat','fromage','oeuf']},
  {name:'Tacos maison', ingredients:['tortilla','tomate','oignon','salade','maïs','poivron','fromage']},
  {name:'Velouté de carottes', ingredients:['carotte','oignon','pommes de terre','lait','beurre','poivre','creme']},
  {name:'Pizza facile', ingredients:['pain','tomate','fromage','champignon','oignon','poivron']},
  {name:'Ratatouille', ingredients:['courgette','tomate','oignon','poivron','aubergine','ail','basilic']},
  {name:'Curry de légumes', ingredients:['courgette','carotte','poivron','oignon','pois','lait de coco','ail','gingembre']},
  {name:'Bowl quinoa', ingredients:['quinoa','avocat','tomate','concombre','salade','maïs','poivron','oeuf']},
  {name:'Gratin de courgettes', ingredients:['courgette','fromage','oignon','lait','beurre','ail','pommes de terre']},
  {name:'Salade de pois chiches', ingredients:['pois chiches','tomate','concombre','oignon','avocat','citron','persil']},
  {name:'Pasta primavera', ingredients:['pates','courgette','tomate','champignon','poivron','ail','parmesan']},
  {name:'Gaspacho', ingredients:['tomate','concombre','oignon','ail','citron','basilic','poivron']},
  {name:'Frittata', ingredients:['oeuf','poivron','champignon','oignon','fromage','epinard']},
  {name:'Crêpes aux légumes', ingredients:['farine','oeuf','courgette','poivron','oignon','fromage','lait']},
  {name:'Risotto aux champignons', ingredients:['riz','champignon','oignon','beurre','fromage','bouillon']},
  {name:'Chips de légumes', ingredients:['courgette','carotte','poivron','oignon','huile','sel']},
  {name:'Mini burritos', ingredients:['tortilla','haricots','tomate','oignon','fromage','salade','maïs']},
  {name:'Moussaka légère', ingredients:['aubergine','tomate','oignon','ail','fromage','pommes de terre']},
  {name:'Potage de pois cassés', ingredients:['pois cassés','carotte','oignon','pommes de terre','bouillon','lait']},
  {name:'Salade niçoise', ingredients:['tomate','oeuf','olive','oignon','poivron','concombre','salade','poisson']},
  {name:'Panang curry', ingredients:['poisson','lait de coco','poivron','oignon','carotte','courgette','gingembre']},
  {name:'Sauté de légumes', ingredients:['brocoli','poivron','champignon','oignon','carotte','ail','soja']},
  {name:'Aubergines grillées', ingredients:['aubergine','tomate','ail','oignon','fromage','basilic']},
  {name:'Galette aux épinards', ingredients:['epinard','oeuf','fromage','feuille de pâte','oignon']},
  {name:'Toast avocat', ingredients:['pain','avocat','tomate','oeuf','oignon','citron']},
  {name:'Poke bowl', ingredients:['riz','poisson','avocat','concombre','tomate','soja','oignon']},
  {name:'Cassoulet végétal', ingredients:['haricots','tomate','oignon','carotte','poivron','courgette','ail']},
  {name:'Tortilla espagnole', ingredients:['pommes de terre','oeuf','oignon','poivron','huile']},
  {name:'Lasagnes végétales', ingredients:['lasagnes','courgette','tomate','fromage','oignon','ail','champignon']},
  {name:'Salade de pâtes', ingredients:['pates','tomate','salade','olive','oignon','poivron','fromage']},
  {name:'Taboulé', ingredients:['semoule','tomate','concombre','oignon','persil','citron','menthe']},
  {name:'Nuggets de légumes', ingredients:['courgette','carotte','poivron','farine','oeuf','fromage']},
  {name:'Paella rapide', ingredients:['riz','poisson','poivron','tomate','oignon','petits pois','safran','bouillon']},
  {name:'Pancakes salés', ingredients:['farine','oeuf','oignon','poivron','fromage','lait']},
  {name:'Légumes vapeur au beurre', ingredients:['carotte','brocoli','courgette','poivron','beurre','ail']},
  {name:'Stir-fry de tofu', ingredients:['tofu','poivron','champignon','oignon','courgette','soja','ail']},
  {name:'Caponata', ingredients:['aubergine','tomate','oignon','courgette','capres','ail','basilic']}
];
(window.EXTRA_RECIPES||[]).forEach(line=>{
  const p=String(line).split('|');if(p.length!==6)return;
  const ing=[],am={};
  p[4].split(',').forEach(g=>{const f=g.split(':');if(!f[0])return;ing.push(f[0]);am[normalize(f[0])]=[Number(f[1])||1,f[2]||'g',f[3]||f[2]||'g']});
  recipeCatalog.push({name:p[0],ingredients:ing,minutes:Number(p[1])||30,level:Number(p[2])?1:0,equip:p[3],amounts:am,steps:p[5].split('#').filter(Boolean)});
});
const recipeAmounts={
  'oeuf':[4,'œuf','œufs'],'tomate':[2,'tomate','tomates'],'oignon':[1,'oignon','oignons'],'poivron':[1,'poivron','poivrons'],
  'courgette':[1,'courgette','courgettes'],'champignon':[150,'g','g'],'fromage':[100,'g','g'],'epinard':[100,'g','g'],
  'riz':[150,'g','g'],'concombre':[1,'concombre','concombres'],'avocat':[1,'avocat','avocats'],'mais':[120,'g','g'],
  'carotte':[2,'carotte','carottes'],'pommes de terre':[400,'g','g'],'poireau':[1,'poireau','poireaux'],'legume':[300,'g','g'],
  'bouillon':[500,'ml','ml'],'pates':[180,'g','g'],'basilic':[10,'g','g'],'wrap':[2,'galette','galettes'],
  'salade':[100,'g','g'],'tortilla':[4,'tortilla','tortillas'],'lait':[200,'ml','ml'],'beurre':[20,'g','g'],
  'poivre':[1,'g','g'],'creme':[100,'ml','ml'],'aubergine':[1,'aubergine','aubergines'],'ail':[2,'gousse','gousses'],
  'pois':[120,'g','g'],'lait de coco':[200,'ml','ml'],'gingembre':[10,'g','g'],'quinoa':[150,'g','g'],
  'pois chiches':[240,'g égouttés','g égouttés'],'citron':[1,'citron','citrons'],'persil':[10,'g','g'],
  'parmesan':[40,'g','g'],'olive':[40,'g','g'],'poisson':[300,'g','g'],'brocoli':[200,'g','g'],
  'soja':[30,'ml','ml'],'tofu':[250,'g','g'],'haricots':[240,'g égouttés','g égouttés'],'lasagnes':[6,'feuille','feuilles'],
  'semoule':[140,'g','g'],'menthe':[8,'g','g'],'farine':[100,'g','g'],'petits pois':[120,'g','g'],
  'safran':[1,'pincée','pincées'],'huile':[15,'ml','ml'],'sel':[3,'g','g'],'pois casses':[160,'g','g'],
  'feuille de pate':[1,'rouleau','rouleaux'],'capres':[20,'g','g']
};
function recipeSteps(recipe){
  if(recipe.steps)return recipe.steps;
  const name=normalize(recipe.name);
  const has=ingredient=>recipe.ingredients.some(item=>normalize(item)===ingredient);
  if(name.includes('gaspacho'))return ['Lave et coupe les légumes en morceaux; retire les graines du concombre si tu préfères une soupe plus douce.','Mixe la tomate, le concombre, l’oignon, l’ail et un filet de citron jusqu’à obtenir une texture lisse.','Assaisonne puis laisse refroidir au réfrigérateur au moins 30 minutes avant de servir.'];
  if((name.includes('nuggets')||name.includes('chips'))&&profile.appliances.includes('airFryer'))return ['Préchauffe l’air fryer à 180 °C et prépare les légumes selon la recette.','Dispose les morceaux en une seule couche dans le panier, sans le surcharger.','Fais cuire 12 à 18 minutes en secouant ou retournant à mi-cuisson; vérifie la cuisson et prolonge si nécessaire.'];
  if((name.includes('soupe')||name.includes('veloute')||name.includes('potage'))&&profile.appliances.includes('microwave')&&!profile.appliances.includes('hob')&&!profile.appliances.includes('multiCooker'))return ['Coupe les légumes en petits morceaux et place-les dans un grand récipient adapté au micro-ondes avec le bouillon.','Couvre en laissant une ouverture et fais cuire par tranches de 5 minutes, en remuant, jusqu’à ce que les légumes soient tendres.','Mixe avec le mixeur, assaisonne et ajoute un peu de crème ou de lait si tu en as.'];
  if((name.includes('omelette')||name.includes('frittata'))&&profile.appliances.includes('microwave')&&!profile.appliances.includes('hob'))return ['Bats les œufs dans un récipient adapté au micro-ondes et ajoute les légumes coupés finement et le fromage.','Couvre sans fermer hermétiquement et fais cuire 1 minute à puissance moyenne.','Remue puis poursuis par tranches de 30 secondes jusqu’à ce que les œufs soient pris à cœur.'];
  if(name.includes('vapeur')&&profile.appliances.includes('microwave')&&!profile.appliances.includes('hob')&&!profile.appliances.includes('multiCooker'))return ['Coupe les légumes en morceaux réguliers et place-les dans un récipient adapté au micro-ondes avec 2 cuillères à soupe d’eau.','Couvre avec un couvercle adapté et fais cuire 4 minutes à puissance élevée.','Vérifie la tendreté puis prolonge par tranches d’une minute; ajoute le beurre et l’ail avant de servir.'];
  if(name.includes('risotto'))return ['Fais revenir l’oignon et les champignons dans le beurre pendant 5 minutes.','Ajoute le riz et remue 1 minute, puis verse le bouillon chaud petit à petit en remuant souvent.','Laisse cuire environ 18 minutes, puis ajoute le fromage et sers crémeux.'];
  if(name.includes('soupe')||name.includes('veloute')||name.includes('potage'))return ['Épluche et coupe les légumes en morceaux de taille similaire.','Fais revenir l’oignon 3 minutes, ajoute les légumes et le bouillon, puis couvre.','Laisse mijoter 20 à 25 minutes jusqu’à ce que les légumes soient tendres; mixe et ajuste l’assaisonnement.'];
  if(name.includes('salade')||name.includes('bowl')||name.includes('poke')||name.includes('taboule'))return [has('riz')||has('quinoa')||has('semoule')||has('pates')?'Fais cuire la céréale ou les pâtes selon les indications du paquet, puis laisse tiédir.':'Lave et essore la salade; prépare les autres ingrédients.', 'Coupe les légumes et les garnitures en morceaux; fais cuire les œufs ou le poisson si nécessaire.','Répartis les ingrédients dans les assiettes et assaisonne avec citron, huile, sel et poivre.'];
  if(name.includes('tortilla espagnole'))return ['Coupe les pommes de terre et l’oignon en fines tranches, puis fais-les cuire doucement à la poêle 15 minutes.','Bats les œufs, verse-les sur les pommes de terre et fais cuire à feu doux jusqu’à ce que la tortilla se tienne.','Retourne-la avec une assiette et cuis l’autre face 3 à 5 minutes.'];
  if(name.includes('omelette')||name.includes('frittata'))return ['Bats les œufs avec le sel et le poivre; coupe les légumes et râpe le fromage.','Fais revenir les légumes à la poêle 5 à 8 minutes, puis verse les œufs battus.','Ajoute le fromage et cuis à feu doux jusqu’à ce que les œufs soient pris.'];
  if(name.includes('crepe')||name.includes('pancake'))return ['Mélange la farine, les œufs et le lait jusqu’à obtenir une pâte lisse; incorpore les légumes râpés ou coupés finement.','Laisse reposer 5 minutes pendant que tu chauffes une poêle légèrement huilée.','Verse une petite louche de pâte et cuis chaque face 2 à 3 minutes; ajoute le fromage en fin de cuisson.'];
  if(name.includes('curry'))return ['Fais revenir l’oignon, l’ail et le gingembre avec un filet d’huile pendant 2 minutes.','Ajoute les légumes coupés et fais-les dorer 5 minutes, puis verse le lait de coco et assaisonne.','Laisse mijoter 15 à 20 minutes jusqu’à ce que les légumes soient tendres; sers avec du riz si tu en as.'];
  if(name.includes('paella'))return ['Fais revenir l’oignon, le poivron et la tomate dans une grande poêle avec un filet d’huile.','Ajoute le riz, le safran et le bouillon chaud; laisse cuire à feu doux sans trop remuer pendant 15 minutes.','Ajoute le poisson et les petits pois, puis poursuis la cuisson 5 à 8 minutes jusqu’à ce que le riz soit tendre.'];
  if(name.includes('wrap')||name.includes('burrito')||name.includes('tacos'))return ['Fais cuire la garniture (légumes, haricots ou viande) à la poêle et assaisonne-la.','Réchauffe les tortillas quelques secondes dans une poêle sèche; répartis la garniture, la salade et le fromage au centre.','Replie les côtés puis roule les tortillas; sers aussitôt avec la tomate et l’avocat.'];
  if(name.includes('toast avocat'))return ['Fais griller le pain jusqu’à ce qu’il soit doré et cuis l’œuf si tu en ajoutes un.','Écrase l’avocat avec un peu de citron, du sel et du poivre, puis étale-le sur le pain.','Ajoute la tomate, l’oignon et l’œuf; sers immédiatement.'];
  if(name.includes('nuggets'))return ['Râpe les légumes et presse-les pour retirer un maximum d’eau.','Mélange-les avec l’œuf, la farine et le fromage, puis forme de petites galettes.','Fais dorer les nuggets dans une poêle huilée 4 à 5 minutes par face, jusqu’à ce qu’ils soient bien cuits.'];
  if(name.includes('poelee'))return ['Coupe les pommes de terre en petits dés pour accélérer la cuisson et émince les autres légumes.','Fais dorer les pommes de terre dans une poêle huilée à feu moyen pendant 12 à 15 minutes en remuant régulièrement.','Ajoute les autres légumes et poursuis la cuisson 8 à 10 minutes; termine avec le fromage ou les herbes.'];
  if(name.includes('pates')||name.includes('pasta'))return ['Fais cuire les pâtes dans une grande casserole d’eau bouillante salée selon le temps indiqué sur le paquet.','Pendant ce temps, fais revenir l’oignon et les légumes à la poêle avec un filet d’huile.','Égoutte les pâtes, mélange-les avec les légumes et le fromage; ajoute un peu d’eau de cuisson si nécessaire.'];
  if(name.includes('lasagnes')||name.includes('gratin')||name.includes('moussaka')||name.includes('pizza'))return ['Préchauffe le four à 200 °C et coupe les légumes en tranches ou petits morceaux.','Dispose les ingrédients en couches dans un plat, ajoute le fromage et un filet d’huile.','Enfourne 25 à 35 minutes, jusqu’à ce que les légumes soient tendres et le dessus bien doré.'];
  if(name.includes('vapeur'))return ['Coupe les légumes en morceaux réguliers et porte un fond d’eau à ébullition dans une casserole équipée d’un panier vapeur.','Fais cuire à couvert 8 à 12 minutes, en vérifiant la tendreté avec la pointe d’un couteau.','Ajoute le beurre, l’ail, le sel et le poivre juste avant de servir.'];
  if(name.includes('chips'))return ['Préchauffe le four à 180 °C et coupe les légumes en tranches très fines.','Mélange-les avec un peu d’huile, du sel et du poivre, puis étale-les sans les superposer sur une plaque.','Enfourne 20 à 30 minutes en surveillant et en retournant à mi-cuisson; laisse refroidir pour les rendre croustillants.'];
  if(name.includes('ratatouille')||name.includes('caponata')||name.includes('aubergine'))return ['Coupe les légumes en dés et fais revenir l’oignon et l’ail dans une grande poêle avec un filet d’huile.','Ajoute les légumes progressivement et fais-les dorer quelques minutes.','Ajoute la tomate, couvre et laisse mijoter 20 à 25 minutes; goûte et ajuste l’assaisonnement.'];
  return ['Lave et coupe les ingrédients en morceaux de taille similaire; prépare l’assaisonnement.','Fais chauffer un filet d’huile dans une grande poêle et cuis d’abord les ingrédients les plus fermes, puis ajoute les plus tendres.','Remue régulièrement pendant 10 à 15 minutes, jusqu’à cuisson complète; ajuste le sel et le poivre avant de servir.'];
}
const HEART='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.500s-7.500-4.600-9.200-9.300C1.700 8 3.600 5 6.800 5c2 0 3.500 1.100 5.200 3 1.700-1.900 3.200-3 5.200-3 3.200 0 5.100 3 4 6.200-1.700 4.700-9.200 9.300-9.200 9.300z"/></svg>';
let favs=new Set();
try{const f=JSON.parse(lsG('frigo_favs')||'[]');if(Array.isArray(f))f.filter(x=>typeof x==='string'&&x.length<=120).slice(0,400).forEach(x=>favs.add(x))}catch(e){}
const isFav=r=>!!r&&favs.has(r.name);
function saveFavs(){lsS('frigo_favs',JSON.stringify([...favs]))}
function favBtnHtml(index){const r=recipeCatalog[index];const on=isFav(r);return `<button type="button" class="fav-btn" data-fav="${index}" aria-pressed="${on}" aria-label="${on?'Retirer des favoris':'Ajouter aux favoris'}">${HEART}</button>`}
function renderFavs(){
  const rows=recipeCatalog.map((recipe,index)=>({recipe,index})).filter(({recipe})=>favs.has(recipe.name)).sort((x,y)=>x.recipe.name.localeCompare(y.recipe.name,'fr'));
  const el=$('#favList');if(!el)return;
  $('#favEmpty').hidden=rows.length>0;
  el.innerHTML=rows.map(({recipe,index})=>{const meta=recipeMetadata(recipe);return `<li class="rrow"><button type="button" data-recipe="${index}"><span class="rn">${esc(recipe.name)}</span><span class="rm">${meta.minutes} min · ${meta.difficulty}</span></button>${favBtnHtml(index)}</li>`}).join('');
  const n=rows.length;$('#favCount').textContent=String(n);$('#favCount').hidden=!n;
}
function refreshFavUi(){
  renderFavs();renderAllRecipes();renderSuggestions();
  const b=$('#favBtn');if(b){const on=isFav(activeRecipe);b.setAttribute('aria-pressed',String(on));b.setAttribute('aria-label',on?'Retirer des favoris':'Ajouter aux favoris');b.innerHTML=HEART}
}
function refreshFavBtn(){const b=$('#favBtn');if(!b)return;const on=isFav(activeRecipe);b.setAttribute('aria-pressed',String(on));b.setAttribute('aria-label',on?'Retirer des favoris':'Ajouter aux favoris');b.innerHTML=HEART}
function toggleFav(index){
  const r=recipeCatalog[index];if(!r)return;
  if(favs.has(r.name))favs.delete(r.name);else favs.add(r.name);
  saveFavs();refreshFavUi();
}
function showRecipeSub(which){
  const fav=which==='fav';
  $('#recipesMain').hidden=fav;$('#recipesFav').hidden=!fav;
  $('#rtabFridge').setAttribute('aria-selected',String(!fav));$('#rtabFav').setAttribute('aria-selected',String(fav));
  if(fav)renderFavs();
}
function recipeLines(recipe,servings){
  return recipe.ingredients.map(ingredient=>{
    const [baseAmount,singular,plural]=(recipe.amounts&&recipe.amounts[normalize(ingredient)])||recipeAmounts[normalize(ingredient)]||[100,'g','g'];
    const amount=baseAmount*servings/2;
    const amountLabel=Number(amount.toFixed(2)).toLocaleString('fr-FR',{maximumFractionDigits:2});
    const present=items.some(item=>normalize(item.name).includes(normalize(ingredient)));
    const unitWord=String(amount===1?singular:plural).replace(/oeuf/g,'œuf');
    const nu=normalize(String(singular).replace(/œ/g,'oe')),ni=normalize(ingredient);
    const isMeasure=/^(g|ml|cl|l|kg)\b/.test(nu)||/^(tranche|gousse|boite|pot|cuillere|rouleau|pave|filet|feuille|cuisse|pincee|galette)/.test(nu);
    const pretty=x=>({'creme':'crème','pates':'pâtes','pate brisee':'pâte brisée','epinard':'épinards','mais':'maïs','chevre':'chèvre'}[x]||x);
    const label=(!isMeasure&&(nu===ni||nu.includes(ni)||recipe.amounts))?`${amountLabel} ${unitWord}`:`${amountLabel} ${unitWord} de ${pretty(ingredient)}`;
    return {ingredient,label,present};
  });
}
function renderRecipeDetails(recipe){
  const rawServings=$('#recipeServings').value;
  if(!rawServings)return;
  const servings=Math.round(Math.max(1,Math.min(20,Number(rawServings)||2)));
  $('#recipeServings').value=servings;
  $('#recipeTitle').textContent=recipe.name;
  const lines=recipeLines(recipe,servings);
  const available=lines.filter(l=>l.present).map(l=>l.ingredient),missing=lines.filter(l=>!l.present).map(l=>l.ingredient);
  $('#recipeIngredients').innerHTML=lines.map(l=>`<li class="${l.present?'':'missing'}">${esc(l.label)}${l.present?' · dans le frigo':' · à prévoir'}</li>`).join('');
  $('#recipeAvailability').textContent=missing.length?`${available.length} ingrédient${available.length!==1?'s':''} disponible${available.length!==1?'s':''} · à prévoir : ${missing.join(', ')}`:'Tous les ingrédients sont dans le frigo.';
  $('#recipeSteps').innerHTML=recipeSteps(recipe).map(step=>`<li>${esc(step)}</li>`).join('');
  resetRecipePanels();
}
function resetRecipePanels(){
  $('#recipeActions').hidden=false;$('#recipeConfirm').hidden=true;$('#recipeDone').hidden=true;
}
let activeRecipe=null;
function openRecipe(index){
  const recipe=recipeCatalog[index];
  if(!recipe)return;
  activeRecipe=recipe;
  $('#recipeServings').value=2;
  renderRecipeDetails(recipe);
  refreshFavBtn();
  $('#recipeDialog').showModal();
}
function localDateKey(date=new Date()){
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
function mealDoneRecently(name){
  const today=new Date();today.setHours(0,0,0,0);
  return mealHistory.some(entry=>{
    if(normalize(entry.name)!==normalize(name))return false;
    const completed=new Date(entry.date+'T00:00:00');
    const age=(today-completed)/864e5;
    return age>=0&&age<7;
  });
}
function recipeEquipmentOptions(recipe){
  if(recipe.equip)return recipe.equip==='none'?[[]]:[[recipe.equip]];
  const name=normalize(recipe.name);
  const has=ingredient=>recipe.ingredients.some(item=>normalize(item)===ingredient);
  if(name.includes('gaspacho'))return [['blender']];
  if(name.includes('salade')||name.includes('bowl')||name.includes('poke')||name.includes('taboule')){
    if(has('pates'))return [['hob']];
    if(has('riz')||has('quinoa'))return [['hob'],['riceCooker'],['multiCooker'],['microwave']];
    if(has('semoule'))return [['hob'],['microwave']];
    return [[]];
  }
  if(name.includes('toast avocat'))return [['hob'],['oven'],['toaster']];
  if(name.includes('chips')||name.includes('nuggets'))return [['oven'],['airFryer']];
  if(name.includes('lasagnes')||name.includes('gratin')||name.includes('moussaka')||name.includes('pizza'))return [['oven']];
  if(name.includes('soupe')||name.includes('veloute')||name.includes('potage'))return [['hob'],['multiCooker'],['microwave','blender']];
  if(name.includes('omelette')||name.includes('frittata'))return [['hob'],['microwave']];
  if(name.includes('riz')&&!name.includes('risotto'))return [['hob'],['riceCooker'],['multiCooker'],['microwave']];
  if(name.includes('vapeur'))return [['hob'],['multiCooker'],['microwave']];
  if(name.includes('crepe')||name.includes('pancake')||name.includes('tortilla espagnole')||name.includes('wrap')||name.includes('burrito')||name.includes('tacos')||name.includes('paella')||name.includes('risotto')||name.includes('curry')||name.includes('pates')||name.includes('pasta')||name.includes('poelee')||name.includes('ratatouille')||name.includes('caponata')||name.includes('saute')||name.includes('stir fry')||name.includes('aubergine')||name.includes('galette')||name.includes('cassoulet'))return [['hob']];
  return [['hob']];
}
const recipeEstimates={
  'omelette aux legumes':[20,0],'salade de riz':[25,0],'soupe de legumes':[35,0],'pates au fromage':[20,0],
  'wrap vegetarien':[15,0],'poelee de pommes de terre':[30,0],'salade verte':[10,0],'tacos maison':[25,0],
  'veloute de carottes':[30,0],'pizza facile':[30,0],'ratatouille':[45,1],'curry de legumes':[35,1],
  'bowl quinoa':[25,0],'gratin de courgettes':[40,1],'salade de pois chiches':[15,0],'pasta primavera':[25,0],
  'gaspacho':[15,0],'frittata':[25,0],'crepes aux legumes':[30,1],'risotto aux champignons':[35,1],
  'chips de legumes':[35,0],'mini burritos':[25,1],'moussaka legere':[55,1],'potage de pois casses':[50,1],
  'salade nicoise':[25,1],'panang curry':[40,1],'saute de legumes':[20,0],'aubergines grillees':[30,0],
  'galette aux epinards':[40,1],'toast avocat':[10,0],'poke bowl':[25,0],'cassoulet vegetal':[45,1],
  'tortilla espagnole':[45,1],'lasagnes vegetales':[55,1],'salade de pates':[20,0],'taboule':[20,0],
  'nuggets de legumes':[35,1],'paella rapide':[45,1],'pancakes sales':[25,0],'legumes vapeur au beurre':[20,0],
  'stir fry de tofu':[25,0],'caponata':[45,1]
};
function recipeMetadata(recipe){
  if(recipe.minutes)return {minutes:recipe.minutes,difficultyRank:recipe.level||0,difficulty:recipe.level?'Intermédiaire':'Facile'};
  const [minutes,difficultyRank]=recipeEstimates[normalize(recipe.name)]||[30,0];
  return {minutes,difficultyRank,difficulty:difficultyRank?'Intermédiaire':'Facile'};
}
function customApplianceIds(){
  if(!profile.appliances.includes('other'))return [];
  const name=normalize(profile.otherAppliance),ids=[];
  if(/plancha|barbecue|gril|grill/.test(name))ids.push('hob');
  if(/air fryer|friteuse sans huile/.test(name))ids.push('airFryer');
  if(/grille pain|toaster/.test(name))ids.push('toaster');
  if(/cuiseur a riz|rice cooker/.test(name))ids.push('riceCooker');
  if(/multicuiseur|robot cuiseur|mijoteuse/.test(name))ids.push('multiCooker');
  if(/micro onde/.test(name))ids.push('microwave');
  if(/mixeur|blender/.test(name))ids.push('blender');
  if(/four/.test(name))ids.push('oven');
  if(/cuiseur vapeur|cuisson vapeur/.test(name))ids.push('steamer');
  return ids;
}
function effectiveAppliances(){
  return [...new Set([...profile.appliances.filter(value=>value!=='other'),...customApplianceIds()])];
}
function recipeFitsEquipment(recipe){
  const available=effectiveAppliances();
  if(!available.length)return true;
  return recipeEquipmentOptions(recipe).some(option=>option.every(appliance=>available.includes(appliance)));
}
function renderProfile(){
  document.querySelectorAll('#applianceGrid input').forEach(input=>{input.checked=profile.appliances.includes(input.value)});
  $('#otherAppliance').value=profile.otherAppliance;
  $('#otherApplianceWrap').hidden=!profile.appliances.includes('other');
  const known=effectiveAppliances().length;
  $('#profileStatus').textContent=!profile.appliances.length?'Aucun filtre équipement : toutes les recettes restent proposées.':!known?'Appareil enregistré; ajoute un nom reconnu pour filtrer les idées, sinon les recettes restent générales.':`${known} équipement${known===1?'':'s'} pris en compte pour filtrer les recettes.`;
}
function markMealDone(index){
  const recipe=recipeCatalog[index];
  if(!recipe||mealDoneRecently(recipe.name))return;
  mealHistory.push({name:recipe.name,date:localDateKey()});
  if(sess)cloud.addMeal(recipe.name).catch(()=>{});
  save();renderSuggestions();
  msg(`« ${recipe.name} » noté comme fait. Il ne sera pas reproposé pendant 7 jours.`);
}
function daysLeftOf(item){
  if(!item||!item.date)return null;
  const t=new Date(item.date+'T00:00:00'),n=new Date();n.setHours(0,0,0,0);
  const d=Math.round((t-n)/864e5);return isFinite(d)?d:null;
}
function urgencyBonus(d){return d===null?0:d<=1?2.5:d<=3?1.6:d<=7?0.7:0}
function renderSuggestions(){
  const suggestionsEl=$('#suggestions');
  if(!criteriaApplied){suggestionsEl.hidden=true;return}
  const stock=items.map(i=>({n:normalize(i.name),d:daysLeftOf(i)}));
  const allMatches=recipeCatalog.map((recipe,index)=>{
    const found=[],missing=[];let score=0,urgent=0;
    recipe.ingredients.forEach(ing=>{
      const k=normalize(ing);
      const hits=stock.filter(x=>x.n.includes(k));
      if(hits.length){
        const days=hits.map(h=>h.d).filter(d=>d!==null);
        const soon=days.length?Math.min(...days):null;
        found.push(ing);score+=1+urgencyBonus(soon);
        if(soon!==null&&soon<=3)urgent++;
      }else missing.push(ing);
    });
    return {recipe,index,matches:found,missing,urgent,score,...recipeMetadata(recipe)};
  }).filter(entry=>entry.matches.length>0&&recipeFitsEquipment(entry.recipe));
  const byCriteria=allMatches.filter(entry=>(recipeCriteria.maxMinutes===null||entry.minutes<=recipeCriteria.maxMinutes)&&(recipeCriteria.difficulty==='any'||entry.difficultyRank<= (recipeCriteria.difficulty==='easy'?0:1)));
  let pool=byCriteria.filter(entry=>!mealDoneRecently(entry.recipe.name));
  const rich=pool.filter(entry=>entry.matches.length>=2);
  if(rich.length>=3)pool=rich;
  const rank=e=>e.score*10-e.minutes/10-e.difficultyRank*2;
  const matches=pool.sort((a,b)=>rank(b)-rank(a)).slice(0,8);

  suggestionsEl.hidden=false;
  if(!matches.length){
    $('#criteriaStatus').textContent='Aucun repas à afficher avec ces critères.';
    suggestionsEl.innerHTML=byCriteria.length?'<p>Toutes ces idées ont été préparées récemment. Essaie d’autres critères ou ajoute des ingrédients pour varier les repas.</p>':allMatches.length?'<p>Aucun plat ne respecte ces critères de temps et de difficulté. Élargis tes choix pour voir plus d’idées.</p>':items.length?'<p>Aucun repas ne correspond à la fois aux ingrédients et aux appareils sélectionnés. Modifie ton profil ou ajoute des ingrédients.</p>':'<p>Ajoute quelques ingrédients pour voir des idées de repas.</p>';
    return;
  }

  const nbUrgent=matches.filter(m=>m.urgent>0).length;
  $('#criteriaStatus').textContent=`${matches.length} idée${matches.length===1?'':'s'}, classées pour utiliser d’abord ce qui périme vite${nbUrgent?` (${nbUrgent} anti-gaspi)`:''}.`;
  suggestionsEl.innerHTML=matches.map(({recipe,index,matches,missing,urgent,minutes,difficulty})=>{
    const manque=missing.slice(0,3);
    return `<div class="suggestion-card"><h4>${esc(recipe.name)}</h4><p class="suggestion-meta">${minutes} min · ${difficulty}</p>${urgent?`<span class="match urgent">⏳ Utilise ${urgent} produit${urgent>1?'s':''} qui périme${urgent>1?'nt':''} bientôt</span>`:''}<p>Dans le frigo : ${matches.map(m=>esc(m)).join(', ')}</p>${manque.length?`<p class="suggestion-missing">Pour varier : ${manque.map(m=>esc(m)).join(', ')}</p>`:''}<span class="match">${matches.length} ingrédient${matches.length>1?'s':''} dans le frigo</span><div class="suggestion-actions"><button type="button" data-recipe="${index}">Voir la recette</button>${favBtnHtml(index)}</div></div>`;
  }).join('');
}
function parseIsoDate(raw){
  const s=String(raw||'').trim();
  if(!s) return null;
  const m=s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if(m){const y=Number(m[1]),mo=Number(m[2]),d=Number(m[3]); const date=new Date(y,mo-1,d); if(date.getFullYear()===y&&date.getMonth()===mo-1&&date.getDate()===d){return `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;}}
  const a=s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if(a){const d=Number(a[1]),mo=Number(a[2]),y=Number(a[3]); const yy=y<100?(y<50?2000+y:1900+y):y; const date=new Date(yy,mo-1,d); if(date.getFullYear()===yy&&date.getMonth()===mo-1&&date.getDate()===d){return `${yy}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;}}
  return null;
}
function extractBestDate(text){
  const raw=(text||'').replace(/\s+/g,' ');
  const seen=new Set();
  const list=[];
  const add=(rawDate,priority=false)=>{const iso=parseIsoDate(rawDate);if(iso&&!seen.has(iso)){seen.add(iso);list.push({iso,raw:rawDate,priority})}};
  const labeled=/(?:DLC|DLUO|EXP(?:IR(?:Y|ATION)?)?|USE BY|BEST BEFORE|DATE DE PEREMPTION|DATE LIMITE|DATE LIMIT|MDD|PEREMPTION)[^0-9]{0,16}(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}|\d{4}[\/.-]\d{1,2}[\/.-]\d{1,2})/gi;
  for(const match of raw.matchAll(labeled))add(match[1],true);
  const general=/(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}|\d{4}[\/.-]\d{1,2}[\/.-]\d{1,2})/g;
  for(const match of raw.matchAll(general))add(match[1]);
  const monthYear=/\b(\d{1,2})\s*\/\s*(\d{2,4})\b|\b(\d{4})\s*\/\s*(\d{1,2})\b/g;
  for(const match of raw.matchAll(monthYear)){
    const month=Number(match[1]||match[4]);
    const year=Number(match[2]||match[3]);
    const fullYear=year<100?(year<50?2000+year:1900+year):year;
    if(month>=1&&month<=12&&fullYear>=2000&&fullYear<=2100){
      const lastDay=new Date(fullYear,month,0).getDate();
      add(`${fullYear}-${String(month).padStart(2,'0')}-${String(lastDay).padStart(2,'0')}`);
    }
  }
  if(!list.length) return null;
  list.sort((a,b)=>Number(b.priority)-Number(a.priority)||new Date(a.iso)-new Date(b.iso));
  const future=list.filter(x=>new Date(x.iso) > new Date(Date.now()-86400000*30));
  return (future[0]||list[0]).iso;
}
let dateTimer=null,dateBusy=false,dateHold=false,dateWorker=null,dateWorkerPromise=null,dateScanRun=0;
let groceryScanItems=[];
async function getDateWorker(){
  if(dateWorker)return dateWorker;
  if(!dateWorkerPromise)dateWorkerPromise=Tesseract.createWorker('fra+eng').catch(error=>{dateWorkerPromise=null;throw error});
  dateWorker=await dateWorkerPromise;
  return dateWorker;
}
async function readDateFromCamera(runId=dateScanRun){
  if(!window.Tesseract){msg('Le moteur OCR n’est pas chargé. Recharge la page et réessaie.');return}
  if(!stream||$('#dateScanControls').hidden){
    await openCameraForDate();
    return;
  }
  if(dateBusy||dateHold||runId!==dateScanRun)return;
  const v=$('#cam');
  if(!v || !v.videoWidth || !v.videoHeight)return;
  const button=$('#readDateAgain');
  dateBusy=true;
  button.disabled=true;
  try{
    if(!dateWorker)msg('Préparation de la lecture automatique…');
    const worker=await getDateWorker();
    if(runId!==dateScanRun||!stream)return;
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    const scale=Math.min(2,1800/Math.max(v.videoWidth,1));
    canvas.width=Math.round(v.videoWidth*scale);canvas.height=Math.round(v.videoHeight*scale);
    ctx.drawImage(v,0,0,canvas.width,canvas.height);
    const candidates=[canvas];
    const crop=document.createElement('canvas'),cropCtx=crop.getContext('2d');
    crop.width=Math.round(canvas.width*.8);crop.height=Math.round(canvas.height*.55);
    cropCtx.filter='grayscale(1) contrast(1.8) brightness(1.15)';
    cropCtx.drawImage(canvas,Math.round(canvas.width*.1),Math.round(canvas.height*.225),crop.width,crop.height,0,0,crop.width,crop.height);
    candidates.push(crop);
    let iso=null;
    for(const image of candidates){
      const result=await worker.recognize(image);
      iso=extractBestDate(result.data&&result.data.text?result.data.text:'');
      if(iso)break;
    }
    if(runId!==dateScanRun||!stream)return;
    if(!iso){
      msg('Recherche automatique… centre la date dans le rectangle et garde le téléphone stable.');
      return;
    }
    $('#date').value=iso;
    dateHold=true;
    frame(true);beep();if(navigator.vibrate)navigator.vibrate(60);
    msg('Date détectée automatiquement : '+iso+'.');
    setTimeout(closeDateCamera,500);
  }catch(e){
    if(runId===dateScanRun)msg('Lecture OCR indisponible. Vérifie ta connexion internet et réessaie.');
  }finally{
    dateBusy=false;
    button.disabled=false;
  }
}
async function scanDateLoop(runId){
  if(runId!==dateScanRun||!stream||dateHold)return;
  await readDateFromCamera(runId);
  if(runId===dateScanRun&&stream&&!dateHold)dateTimer=setTimeout(()=>scanDateLoop(runId),450);
}
function parseGroceryList(text){
  const ignored=/^(liste(?: de courses?)?|courses?|liste|a acheter|a ne pas oublier|produits?|ingredients?|total|sous.total|merci|date|magasin)\s*[:\-]*$/i;
  const seen=new Set();
  return String(text||'').split(/\r?\n/).map(line=>line.trim()
    .replace(/^(?:\[[ xX✓✔]?\]|[•·▪◦*\-–—]|\d{1,2}[.)])\s*/,'')
    .replace(/\s+/g,' ')
    .replace(/^[|:;,.]+|[|:;,.]+$/g,'')
    .trim())
    .filter(line=>line.length>1&&line.length<=80&&!ignored.test(normalize(line))&&/[a-zA-ZÀ-ÿ]/.test(line))
    .filter(line=>{const key=normalize(line);if(seen.has(key))return false;seen.add(key);return true;});
}
async function loadGroceryImage(file){
  if(window.createImageBitmap)return createImageBitmap(file,{imageOrientation:'from-image'});
  return new Promise((resolve,reject)=>{
    const url=URL.createObjectURL(file),image=new Image();
    image.onload=()=>{URL.revokeObjectURL(url);resolve(image)};
    image.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('image-load'))};
    image.src=url;
  });
}
function prepareGroceryImages(image){
  const width=image.width||image.naturalWidth,height=image.height||image.naturalHeight,longest=Math.max(width,height);
  const scale=longest<1800?Math.min(2,1800/longest):Math.min(1,2800/longest);
  const original=document.createElement('canvas');
  original.width=Math.max(1,Math.round(width*scale));original.height=Math.max(1,Math.round(height*scale));
  const originalContext=original.getContext('2d',{willReadFrequently:true});
  originalContext.imageSmoothingEnabled=true;originalContext.imageSmoothingQuality='high';
  originalContext.drawImage(image,0,0,original.width,original.height);

  const contrast=document.createElement('canvas');contrast.width=original.width;contrast.height=original.height;
  const contrastContext=contrast.getContext('2d',{willReadFrequently:true});
  contrastContext.filter='grayscale(1) contrast(1.45) brightness(1.08)';
  contrastContext.drawImage(original,0,0);

  const thresholded=document.createElement('canvas');thresholded.width=contrast.width;thresholded.height=contrast.height;
  const thresholdContext=thresholded.getContext('2d',{willReadFrequently:true});
  const pixels=contrastContext.getImageData(0,0,contrast.width,contrast.height),histogram=new Uint32Array(256);
  for(let i=0;i<pixels.data.length;i+=4){const gray=Math.round(.299*pixels.data[i]+.587*pixels.data[i+1]+.114*pixels.data[i+2]);histogram[gray]++}
  const total=contrast.width*contrast.height;let sum=0;
  for(let i=0;i<256;i++)sum+=i*histogram[i];
  let backgroundSum=0,backgroundWeight=0,bestVariance=0,threshold=128;
  for(let i=0;i<256;i++){
    backgroundWeight+=histogram[i];if(!backgroundWeight)continue;
    const foregroundWeight=total-backgroundWeight;if(!foregroundWeight)break;
    backgroundSum+=i*histogram[i];
    const meanBackground=backgroundSum/backgroundWeight,meanForeground=(sum-backgroundSum)/foregroundWeight;
    const variance=backgroundWeight*foregroundWeight*(meanBackground-meanForeground)**2;
    if(variance>bestVariance){bestVariance=variance;threshold=i;}
  }
  for(let i=0;i<pixels.data.length;i+=4){
    const gray=.299*pixels.data[i]+.587*pixels.data[i+1]+.114*pixels.data[i+2],value=gray>=threshold?255:0;
    pixels.data[i]=value;pixels.data[i+1]=value;pixels.data[i+2]=value;pixels.data[i+3]=255;
  }
  thresholdContext.putImageData(pixels,0,0);
  return{original,contrast,thresholded};
}
function renderGroceryItems(){
  $('#groceryItems').innerHTML=groceryScanItems.map((name,index)=>`<div class="grocery-row"><input type="checkbox" data-grocery-select="${index}" checked aria-label="Ajouter ${esc(name)}"><input type="text" data-grocery-name="${index}" value="${esc(name)}" aria-label="Nom du produit ${index+1}"><input type="date" data-grocery-date="${index}" aria-label="Date de péremption pour ${esc(name)}"></div>`).join('');
  $('#addGroceries').disabled=!groceryScanItems.length;
}
async function scanGroceryPhoto(file){
  if(!file)return;
  if(!window.Tesseract){msg('Le lecteur de texte n’a pas pu se charger. Vérifie ta connexion et réessaie.');return}
  groceryScanItems=[];
  renderGroceryItems();
  $('#groceryStatus').textContent='Lecture de la liste…';
  if(!$('#groceryDialog').open)$('#groceryDialog').showModal();
  try{
    const worker=await getDateWorker();
    $('#groceryStatus').textContent='Amélioration de la photo…';
    const image=await loadGroceryImage(file),variants=prepareGroceryImages(image);
    if(image.close)image.close();
    const passes=[
      {image:variants.original,mode:Tesseract.PSM.AUTO},
      {image:variants.original,mode:Tesseract.PSM.SPARSE_TEXT},
      {image:variants.contrast,mode:Tesseract.PSM.SINGLE_BLOCK},
      {image:variants.thresholded,mode:Tesseract.PSM.SPARSE_TEXT}
    ];
    const candidates=new Map();
    try{
      for(let index=0;index<passes.length;index++){
        $('#groceryStatus').textContent=`Lecture haute précision ${index+1}/${passes.length}…`;
        await worker.setParameters({tessedit_pageseg_mode:passes[index].mode});
        const result=await worker.recognize(passes[index].image);
        const confidence=Number(result.data&&result.data.confidence)||0;
        parseGroceryList(result.data&&result.data.text?result.data.text:'').forEach(name=>{
          const key=normalize(name),existing=candidates.get(key);
          if(existing){existing.count++;if(confidence>existing.confidence){existing.name=name;existing.confidence=confidence;}}
          else candidates.set(key,{name,count:1,confidence});
        });
      }
    }finally{
      await worker.setParameters({tessedit_pageseg_mode:Tesseract.PSM.AUTO});
    }
    groceryScanItems=[...candidates.values()].sort((a,b)=>b.count-a.count||b.confidence-a.confidence).map(candidate=>candidate.name);
    renderGroceryItems();
    $('#groceryStatus').textContent=groceryScanItems.length?`${groceryScanItems.length} produit${groceryScanItems.length===1?'':'s'} candidat${groceryScanItems.length===1?'':'s'} détecté${groceryScanItems.length===1?'':'s'} en croisant 4 lectures. Vérifie chaque nom et chaque date.`:'Aucun produit détecté. Essaie une photo plus nette, bien éclairée, sans ombre et cadrée sur toute la liste.';
  }catch(error){
    $('#groceryStatus').textContent='La lecture a échoué. Vérifie la connexion internet et réessaie avec une photo plus nette.';
  }
}
async function addGroceryItems(){
  const selected=[...document.querySelectorAll('#groceryItems .grocery-row')].filter(row=>row.querySelector('[data-grocery-select]').checked).map(row=>({name:row.querySelector('[data-grocery-name]').value.trim(),date:row.querySelector('[data-grocery-date]').value})).filter(item=>item.name);
  if(!selected.length){$('#groceryStatus').textContent='Coche au moins un produit à ajouter.';return}
  const created=selected.map((item,index)=>({id:Date.now()+index,code:'',name:item.name,date:item.date}));
  if(sess){
    try{await cloud.addItems(created)}
    catch(error){$('#groceryStatus').textContent='La synchronisation a échoué. Réessaie avant de fermer la liste.';return}
  }
  items.push(...created);save();render();$('#groceryDialog').close();
  msg(`${created.length} produit${created.length===1?'':'s'} ajouté${created.length===1?'':'s'} au frigo.`);
}
async function openCameraForDate(){
  if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){msg('Caméra indisponible ici. Utilise le formulaire pour saisi la date à la main.');return}
  if(stream){stop();}
  try{actx=actx||new (window.AudioContext||window.webkitAudioContext)();if(actx.state==='suspended')actx.resume()}catch(e){}
  msg('Positionne la date de péremption dans le cadre…');
  try{
    stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}},audio:false});
  }catch(e){
    stream=null;
    msg('Caméra inaccessible. Vérifie l’autorisation de la caméra puis réessaie.');
    return;
  }
  const v=$('#cam');
  v.srcObject=stream;
  $('#camwrap').hidden=false;
  $('#dateScanControls').hidden=false;
  $('#scan').textContent='Arrêter la caméra';
  try{await v.play()}catch(e){}
  try{stream.getVideoTracks()[0].applyConstraints({advanced:[{focusMode:'continuous'}]}).catch(()=>{})}catch(e){}
  const runId=++dateScanRun;
  frame(false);
  msg('Recherche automatique : place la date dans le rectangle.');
  scanDateLoop(runId);
}
function closeDateCamera(){
  stop();
  $('#dateScanControls').hidden=true;
}
function days(iso){const [y,m,d]=iso.split('-').map(Number);const t=new Date();const a=new Date(y,m-1,d),b=new Date(t.getFullYear(),t.getMonth(),t.getDate());return Math.round((a-b)/864e5)}
function fmt(iso){return new Date(iso+'T00:00').toLocaleDateString('fr-FR',{weekday:'short',day:'numeric',month:'short'})}
function shoppingData(){const data={};shoppingList.forEach(item=>data[item.id]=item);return data}
let shopDirty=lsG('frigo_shop_dirty')==='1';
function setShopDirty(v){shopDirty=v;lsS('frigo_shop_dirty',v?'1':'')}
async function persistShopping(){
  save();
  if(!sess)return true;
  try{await cloud.syncShopping();setShopDirty(false);return true}catch(error){setShopDirty(true);return false}
}
function codeForName(name){
  const n=normalize(name);
  for(const [c,v] of Object.entries(names||{}))if(normalize(String(v))===n)return c;
  const it=items.find(i=>i.code&&normalize(i.name)===n);
  return it?it.code:'';
}
function addShoppingCandidate(name,code){
  if(shoppingList.some(item=>normalize(item.name)===normalize(name)))return false;
  shoppingList.push({id:String(Date.now())+'-'+Math.random().toString(36).slice(2,7),name:name.trim(),price:'',checked:false,code:String(code||codeForName(name)||'').replace(/\D/g,''),priceSrc:'',priceNote:''});
  renderShoppingList();
  fillPrices();
  return true;
}
// ===== Prix automatiques (Open Prices, par code-barres) =====
const monthYear=d=>{try{return new Date(d+'T12:00:00').toLocaleDateString('fr-FR',{month:'short',year:'numeric'})}catch(e){return ''}};
async function fetchPrice(code){
  if(!sb||!me)return null;
  try{
    const {data,error}=await sb.functions.invoke('frigo-prices',{body:{code}});
    if(error)return null;
    return data&&data.found?data:{found:false};
  }catch(e){return null}
}
let priceBusy=false;
async function fillPrices(force){
  if(priceBusy||!sb||!me)return;
  priceBusy=true;
  try{
    let changed=false;
    for(const it of shoppingList){
      if(!it.code||it.price!==''||(it.priceSrc&&!force))continue;
      if(force&&it.priceSrc==='manual')continue;
      const r=await fetchPrice(it.code);
      if(r===null)continue;
      if(r.found){
        it.price=String(r.price);it.priceSrc='auto';
        it.priceNote=[r.shop,r.city,r.date?monthYear(r.date):''].filter(Boolean).join(' · ');
      }else{it.priceSrc='none';it.priceNote=''}
      changed=true;
    }
    if(changed){renderShoppingList();await persistShopping()}
  }finally{priceBusy=false}
}
function renderShoppingSummary(){
  const checked=shoppingList.filter(item=>item.checked);
  const priced=checked.filter(item=>item.price!==''&&Number.isFinite(Number(item.price))&&Number(item.price)>=0);
  const total=priced.reduce((sum,item)=>sum+Number(item.price),0);
  $('#shoppingTotal').textContent=new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR'}).format(total);
  const missing=checked.length-priced.length;
  const hasAuto=checked.some(item=>item.priceSrc==='auto'&&item.price!=='');
  $('#shoppingSummaryText').textContent=(!checked.length?'Coche des articles et renseigne leur prix.':missing?`${priced.length} prix compté${priced.length===1?'':'s'} · ${missing} prix à renseigner.`:`${checked.length} article${checked.length===1?'':'s'} coché${checked.length===1?'':'s'} pris en compte.`)+(hasAuto?' Prix indicatifs (Open Prices).':'');
}
function renderShoppingList(){
  const isHead=item=>String(item.id).startsWith('rh-');
  const keyOf=item=>{const m=/^ri-([a-z0-9]+)-/.exec(String(item.id));return m?m[1]:''};
  const heads=new Set(shoppingList.filter(isHead).map(x=>x.id.slice(3)));
  const row=item=>`<li class="shopping-entry"><input type="checkbox" data-shopping-check="${esc(item.id)}" ${item.checked?'checked':''} aria-label="Inclure ${esc(item.name)} dans le total"><span class="shopping-entry-name">${esc(item.name)}${item.priceSrc==='auto'&&item.price!==''?'<small class="price-note">Prix relevé : '+esc(item.priceNote||'magasin inconnu')+'</small>':''}</span><label class="shopping-price${item.priceSrc==='auto'?' auto':''}"><input type="number" data-shopping-price="${esc(item.id)}" min="0" step="0.01" value="${esc(item.price)}" placeholder="0,00" aria-label="Prix estimé pour ${esc(item.name)}"><span>€</span></label><button type="button" data-shopping-remove="${esc(item.id)}" aria-label="Retirer ${esc(item.name)}">Retirer</button></li>`;
  const parts=[];
  shoppingList.filter(x=>!isHead(x)&&!heads.has(keyOf(x))).forEach(x=>parts.push(row(x)));
  shoppingList.filter(isHead).forEach(hd=>{
    const k=hd.id.slice(3);
    parts.push(`<li class="recipe-group-head"><span class="rg-title">Recette : ${esc(hd.name)}</span><button type="button" data-shopping-remove="${esc(hd.id)}" aria-label="Retirer la recette ${esc(hd.name)} et ses ingrédients">Retirer la recette</button></li>`);
    shoppingList.filter(x=>keyOf(x)===k).forEach(x=>parts.push(row(x).replace('class="shopping-entry"','class="shopping-entry in-recipe"')));
  });
  $('#shoppingItems').innerHTML=parts.join('');
  $('#shoppingEmpty').hidden=shoppingList.length>0;
  const realCount=shoppingList.filter(x=>!String(x.id).startsWith('rh-')).length;
  $('#shoppingTabCount').textContent=realCount?String(realCount):'';
  $('#shoppingTabCount').hidden=!realCount;
  renderShoppingSummary();
}
function render(){
  items.sort((a,b)=>{const aDate=String(a.date||''),bDate=String(b.date||'');if(!aDate)return bDate?1:0;if(!bDate)return -1;return aDate.localeCompare(bDate)});
  const q1=i=>Math.max(1,Number(i.qty)||1);const urgent=items.filter(i=>i.date&&days(i.date)<=2).reduce((t,i)=>t+q1(i),0);
  const undated=items.filter(i=>!i.date).reduce((t,i)=>t+q1(i),0);
  const units=items.reduce((t,i)=>t+q1(i),0);$('#cnt').textContent=units+' produit'+(units>1?'s':'');
  $('#sum').textContent=urgent?urgent+' produit'+(urgent>1?'s':'')+' à consommer très vite.':undated?undated+' produit'+(undated>1?'s':'')+' sans date de péremption.':(items.length?'Rien d’urgent pour l’instant.':'Scanne un produit, note sa date, on s’occupe du reste.');
  $('#list').innerHTML=items.length?items.map(i=>{
    const hasDate=/^\d{4}-\d{2}-\d{2}$/.test(String(i.date||'')),n=hasDate?days(i.date):null,cls=!hasDate?'':n<=2?'bad':n<=5?'warn':'';
    const big=!hasDate?'—':n<0?'−'+Math.abs(n):n,small=!hasDate?'sans date':n<0?'jour'+(Math.abs(n)>1?'s':'')+' de retard':n===0?'aujourd’hui':n===1?'jour':'jours';
    const dateLabel=hasDate?fmt(i.date):'Date non renseignée';
    return `<li class="${cls}"><div class="d"><b>${big}</b><small>${small}</small></div><div><div class="n">${esc(i.name)}${(Number(i.qty)||1)>1?' <span class="qty-badge">×'+(Number(i.qty)||1)+'</span>':''}</div><div class="dt">${dateLabel}${sess&&i.by&&members[i.by]?' · ajouté par '+esc(members[i.by].name):''}</div><div class="act"><button data-a="eat" data-id="${Number(i.id)}">Consommé${(Number(i.qty)||1)>1?' −1':''}</button><button data-a="out" data-id="${Number(i.id)}">Jeté${(Number(i.qty)||1)>1?' −1':''}</button><button data-a="edit" data-id="${Number(i.id)}">Modifier</button>${hasDate?`<button data-a="ics" data-id="${Number(i.id)}">Rappel</button>`:''}</div></div></li>`}).join('')
    :'<li class="empty" style="display:block;border-left:1px dashed var(--line)">Le frigo est vide. Ajoute ton premier produit ci-dessus.</li>';
  const t=hist.eaten+hist.thrown;
  $('#stats').textContent=t?hist.eaten+' consommé'+(hist.eaten>1?'s':'')+', '+hist.thrown+' jeté'+(hist.thrown>1?'s':'')+' ('+Math.round(hist.eaten/t*100)+' % sauvés)':'';
  renderSuggestions();
}
async function lookup(code){
  if(names[code]){$('#name').value=names[code];msg('Produit reconnu : touche la durée (+5 j…) pour l’ajouter.');return}
  msg('Recherche du produit…');
  try{
    const c=new AbortController();setTimeout(()=>c.abort(),5000);
    const r=await fetch('https://world.openfoodfacts.org/api/v2/product/'+encodeURIComponent(code)+'.json?fields=product_name,brands',{signal:c.signal});
    const j=await r.json();const p=j.product;
    if(p&&p.product_name){const clean=x=>String(x).replace(/[\u0000-\u001f\u007f<>]/g,'').trim().slice(0,100);$('#name').value=clean(p.product_name+(p.brands?' – '+String(p.brands).split(',')[0]:''));msg('Produit trouvé : touche la durée (+5 j…) pour l’ajouter.');return}
    msg('Produit introuvable : saisis son nom, puis touche la durée.');
  }catch(e){msg('Recherche en ligne indisponible : saisis le nom, il sera retenu pour la prochaine fois.')}
}
let hold=false,busy=false,mfr=null,hints=null,t0=0,fromScan=false,lookupP=null;
const cv=document.createElement('canvas');
function stop(){hold=false;busy=false;dateHold=false;dateScanRun++;clearInterval(timer);clearTimeout(dateTimer);timer=null;dateTimer=null;if(stream){stream.getTracks().forEach(t=>t.stop());stream=null}$('#cam').srcObject=null;$('#camwrap').hidden=true;$('#dateScanControls').hidden=true;$('#scan').textContent='Scanner un code-barres'}
function ctx(){const c=$('#ov'),v=$('#cam');c.width=v.clientWidth;c.height=v.clientHeight;return c.getContext('2d')}
function frame(ok){
  const g=ctx(),w=g.canvas.width,h=g.canvas.height,bw=w*.82,bh=h*.42,x=(w-bw)/2,y=(h-bh)/2;
  g.clearRect(0,0,w,h);g.setLineDash(ok?[]:[10,8]);g.lineWidth=ok?6:3;
  g.strokeStyle=ok?'#2ecc71':'rgba(255,255,255,.9)';g.fillStyle='rgba(46,204,113,.2)';
  g.beginPath();if(g.roundRect)g.roundRect(x,y,bw,bh,14);else g.rect(x,y,bw,bh);if(ok)g.fill();g.stroke();
}
function idle(){if(!hold)frame(false)}
function crop(){
  const v=$('#cam'),vw=v.videoWidth,vh=v.videoHeight,bw=v.clientWidth,bh=v.clientHeight;
  if(!vw||!vh||!bw)return null;
  const k=Math.max(bw/vw,bh/vh),ox=(bw-vw*k)/2,oy=(bh-vh*k)/2;
  const sx=Math.max(0,(bw*.09-ox)/k),sy=Math.max(0,(bh*.29-oy)/k);
  return{sx,sy,sw:Math.min(vw-sx,bw*.82/k),sh:Math.min(vh-sy,bh*.42/k)};
}
let actx=null;
function beep(){
  try{if(!actx)return;const t=actx.currentTime,o=actx.createOscillator(),g=actx.createGain();
    o.type='square';o.frequency.value=1800;g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(.3,t+.01);g.gain.exponentialRampToValueAtTime(.0001,t+.2);
    o.connect(g);g.connect(actx.destination);o.start(t);o.stop(t+.22)}catch(e){}
}
function found(code){
  hold=true;frame(true);beep();if(navigator.vibrate)navigator.vibrate(60);msg('Code lu : '+code);
  setTimeout(()=>{stop();$('#code').value=code;fromScan=true;lookupP=lookup(code).finally(()=>{lookupP=null});$('.chips').scrollIntoView({behavior:'smooth',block:'center'})},300);
}
function tick(){
  if(hold||busy)return;
  const v=$('#cam');if(v.readyState<2)return;
  const r=crop();if(!r||r.sw<20||r.sh<20)return;
  busy=true;
  try{
    const sc=Math.min(1,1600/r.sw);cv.width=Math.round(r.sw*sc);cv.height=Math.round(r.sh*sc);
    cv.getContext('2d',{willReadFrequently:true}).drawImage(v,r.sx,r.sy,r.sw,r.sh,0,0,cv.width,cv.height);
    const src=new ZXing.HTMLCanvasElementLuminanceSource(cv);
    let res=null;
    for(const B of [ZXing.HybridBinarizer,ZXing.GlobalHistogramBinarizer]){
      try{res=mfr.decode(new ZXing.BinaryBitmap(new B(src)),hints);break}catch(e){}
    }
    if(res)found(res.getText());
    else if(Date.now()-t0>7000)msg('Rien lu. Éloigne un peu le téléphone (15 à 20 cm), évite les reflets et garde le code bien droit dans le cadre.');
  }catch(e){}
  busy=false;
}
async function scan(){
  if(timer||stream){stop();msg('');return}
  try{actx=actx||new (window.AudioContext||window.webkitAudioContext)();if(actx.state==='suspended')actx.resume()}catch(e){}
  if(!window.ZXing){msg('Le lecteur de codes-barres n’a pas pu se charger. Vérifie ta connexion ou saisis le code à la main.');return}
  if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){msg('Caméra indisponible ici. Ouvre l’appli depuis son adresse https dans Safari.');return}
  msg('Ouverture de la caméra…');
  try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}},audio:false})}
  catch(e){stream=null;msg(e&&e.name==='NotAllowedError'?'Accès à la caméra refusé. Va dans Réglages > Safari > Caméra, choisis Autoriser (ou Demander), puis réessaie.':'Caméra inaccessible ('+((e&&e.name)||'erreur')+'). Ferme les autres applis qui l’utilisent et réessaie.');return}
  try{stream.getVideoTracks()[0].applyConstraints({advanced:[{focusMode:'continuous'}]}).catch(()=>{})}catch(e){}
  const v=$('#cam');v.setAttribute('playsinline','');v.muted=true;v.srcObject=stream;
  $('#camwrap').hidden=false;$('#scan').textContent='Arrêter la caméra';
  try{await v.play()}catch(e){}
  const F=ZXing.BarcodeFormat;
  hints=new Map();hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS,[F.EAN_13,F.EAN_8,F.UPC_A,F.UPC_E]);hints.set(ZXing.DecodeHintType.TRY_HARDER,true);
  mfr=new ZXing.MultiFormatReader();
  hold=false;busy=false;t0=Date.now();
  idle();setTimeout(idle,400);
  msg('Place le code-barres dans le cadre : il devient vert quand il est bien placé.');
  timer=setInterval(tick,130);
}
async function add(){
  const name=$('#name').value.trim(),date=$('#date').value,code=$('#code').value.trim(),qty=Math.min(99,Math.max(1,Math.round(Number($('#qty').value))||1));
  if(!name){msg('Indique le nom du produit.');return}
  if(!date){msg('Choisis la date de péremption.');return}
  const it={id:Date.now(),code,name,date,qty};
  if(sess){try{await cloud.addItems([it]);if(code)cloud.setName(code,name).catch(()=>{})}catch(err){msg('Pas de connexion : produit non ajouté. Réessaie.');return}}
  items.push(it);
  if(code)names[code]=name;
  save();render();
  ['#code','#name','#date'].forEach(s=>$(s).value='');$('#qty').value='1';
  msg('« '+name+' »'+(qty>1?' ×'+qty:'')+' ajouté.');
  if(fromScan&&$('#chain').checked){fromScan=false;setTimeout(scan,250)}else fromScan=false;
}
document.querySelectorAll('.chips button').forEach(b=>b.onclick=async()=>{
  const d=new Date();d.setDate(d.getDate()+Number(b.dataset.d));
  $('#date').value=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
  if(lookupP)await lookupP;
  if($('#name').value.trim())add();
  else{msg('Date choisie. Indique le nom du produit, puis touche « Ajouter au frigo ».');$('#name').focus()}
});
$('#scan').onclick=scan;$('#add').onclick=add;
$('#qtyMinus').onclick=()=>setQty($('#qty'),-1);$('#qtyPlus').onclick=()=>setQty($('#qty'),1);
$('#editQtyMinus').onclick=()=>setQty($('#editQty'),-1);$('#editQtyPlus').onclick=()=>setQty($('#editQty'),1);
$('#saveEdit').onclick=saveEdit;$('#cancelEdit').onclick=$('#closeEdit').onclick=()=>$('#editDialog').close();
$('#scanGrocery').onclick=()=>{if(stream||timer)stop();$('#groceryPhoto').click()};
$('#groceryPhoto').addEventListener('change',e=>{const file=e.target.files&&e.target.files[0];e.target.value='';if(file)scanGroceryPhoto(file)});
$('#groceryItems').addEventListener('input',e=>{if(e.target.matches('[data-grocery-name]'))groceryScanItems[Number(e.target.dataset.groceryName)]=e.target.value});
$('#groceryItems').addEventListener('change',e=>{if(e.target.matches('[data-grocery-select]'))$('#addGroceries').disabled=!document.querySelector('#groceryItems [data-grocery-select]:checked')});
$('#addGroceries').onclick=addGroceryItems;
$('#closeGrocery').onclick=()=>$('#groceryDialog').close();
$('#rescanGroceries').onclick=()=>{$('#groceryDialog').close();$('#groceryPhoto').click()};
$('#scanDate').onclick=readDateFromCamera;
$('#readDateAgain').onclick=readDateFromCamera;
$('#closeDateCamera').onclick=closeDateCamera;
$('#suggestions').addEventListener('click',e=>{const doneButton=e.target.closest('button[data-done-recipe]');if(doneButton){markMealDone(Number(doneButton.dataset.doneRecipe));return}const recipeButton=e.target.closest('button[data-recipe]');if(recipeButton)openRecipe(Number(recipeButton.dataset.recipe))});
$('#recipeServings').addEventListener('input',()=>{if(activeRecipe)renderRecipeDetails(activeRecipe)});
$('#closeRecipe').onclick=()=>$('#recipeDialog').close();
document.querySelectorAll('.tab').forEach(button=>button.addEventListener('click',()=>{
  const selected=button.dataset.tab;
  $('#fridgeTab').hidden=selected!=='fridge';
  $('#recipesTab').hidden=selected!=='recipes';
  if(selected==='fridge'&&typeof ntPromptRefresh==='function')ntPromptRefresh();
  if(selected==='recipes'){renderSuggestions();renderAllRecipes();renderFavs()}
  $('#profileTab').hidden=selected!=='profile';
  $('#shoppingTab').hidden=selected!=='shopping';
  document.querySelectorAll('.tab').forEach(tab=>tab.setAttribute('aria-selected',String(tab===button)));
}));
$('#applianceGrid').addEventListener('change',e=>{
  if(!e.target.matches('input[type="checkbox"]'))return;
  profile.appliances=[...document.querySelectorAll('#applianceGrid input:checked')].map(input=>input.value);
  save();renderProfile();renderSuggestions();cloudSaveProfile();
});
function updateCriteriaButton(){
  $('#applyRecipeCriteria').disabled=!$('#recipeTime').value||!$('#recipeDifficulty').value;
}
function applyCriteria(){
  const time=$('#recipeTime').value||'any',difficulty=$('#recipeDifficulty').value||'any';
  recipeCriteria={maxMinutes:time==='any'?null:Number(time),difficulty};
  criteriaApplied=true;
  renderSuggestions();
}
['#recipeTime','#recipeDifficulty'].forEach(selector=>$(selector).addEventListener('change',applyCriteria));
// ----- toutes les recettes (recherche) -----
function renderAllRecipes(){
  const list=$('#allRecipes');if(!list)return;
  const q=normalize($('#recipeSearch').value);
  const stock=items.map(i=>normalize(i.name));
  const rows=recipeCatalog.map((recipe,index)=>({recipe,index})).filter(({recipe})=>!q||normalize(recipe.name).includes(q)||recipe.ingredients.some(i=>normalize(i).includes(q)))
    .sort((x,y)=>x.recipe.name.localeCompare(y.recipe.name,'fr'));
  $('#allRecipesCount').textContent=`${rows.length} recette${rows.length>1?'s':''}${q?' trouvée'+(rows.length>1?'s':''):''}.`;
  list.innerHTML=rows.map(({recipe,index})=>{
    const meta=recipeMetadata(recipe);
    const have=recipe.ingredients.filter(ing=>stock.some(n=>n.includes(normalize(ing)))).length;
    return `<li class="rrow"><button type="button" data-recipe="${index}"><span class="rn">${esc(recipe.name)}</span><span class="rm">${meta.minutes} min · ${meta.difficulty}${have?` · <b>${have}/${recipe.ingredients.length} au frigo</b>`:''}</span></button>${favBtnHtml(index)}</li>`;
  }).join('');
}
$('#recipeSearch').addEventListener('input',renderAllRecipes);
$('#rtabFridge').onclick=()=>showRecipeSub('main');
$('#rtabFav').onclick=()=>showRecipeSub('fav');
$('#favList').addEventListener('click',e=>{const b=e.target.closest('button[data-recipe]');if(b)openRecipe(Number(b.dataset.recipe))});
$('#favBtn').onclick=()=>{if(activeRecipe)toggleFav(recipeCatalog.indexOf(activeRecipe))};
document.addEventListener('click',e=>{const b=e.target.closest('button[data-fav]');if(b)toggleFav(Number(b.dataset.fav))});
$('#allRecipes').addEventListener('click',e=>{const b=e.target.closest('button[data-recipe]');if(b)openRecipe(Number(b.dataset.recipe))});
// ----- « Je veux faire cette recette » -> liste de courses -----
function missingLines(){
  if(!activeRecipe)return [];
  const servings=Math.round(Math.max(1,Math.min(20,Number($('#recipeServings').value)||2)));
  return recipeLines(activeRecipe,servings).filter(l=>!l.present);
}
$('#wantRecipe').onclick=()=>{
  if(!activeRecipe)return;
  const miss=missingLines();
  $('#recipeActions').hidden=true;
  if(!miss.length){
    $('#recipeConfirmText').textContent='Tu as déjà tous les ingrédients dans ton frigo : rien à ajouter à la liste de courses.';
    $('#recipeConfirmList').innerHTML='';
    $('#acceptRecipe').textContent='Super, c’est noté';
  }else{
    $('#recipeConfirmText').textContent=`Ces ${miss.length} ingrédient${miss.length>1?'s':''} seront ajouté${miss.length>1?'s':''} à ta liste de courses :`;
    $('#recipeConfirmList').innerHTML=miss.map(l=>`<li>${esc(l.label)}</li>`).join('');
    $('#acceptRecipe').textContent='J’accepte, je veux faire la recette';
  }
  $('#recipeConfirm').hidden=false;
};
$('#cancelRecipe').onclick=resetRecipePanels;
$('#acceptRecipe').onclick=async()=>{
  const miss=missingLines();
  let added=0,already=0;
  const key=Date.now().toString(36)+Math.random().toString(36).slice(2,5);
  const fresh=[];
  miss.forEach(l=>{
    const k=normalize(l.ingredient);
    if(shoppingList.some(s=>!String(s.id).startsWith('rh-')&&normalize(s.name).includes(k))){already++;return}
    fresh.push({id:'ri-'+key+'-'+Math.random().toString(36).slice(2,7),name:l.label.trim().slice(0,80),price:'',checked:true,code:'',priceSrc:'',priceNote:''});
    added++;
  });
  if(fresh.length)shoppingList.push({id:'rh-'+key,name:activeRecipe.name.slice(0,80),price:'',checked:false,code:'',priceSrc:'',priceNote:''},...fresh);
  renderShoppingList();
  const ok=await persistShopping();
  $('#recipeConfirm').hidden=true;
  $('#recipeDoneText').textContent=(miss.length?`C’est fait : ${added} ingrédient${added>1?'s':''} ajouté${added>1?'s':''} à ta liste de courses`+(already?` (${already} déjà dans la liste)`:'')+'.':'Bonne cuisine !')+(ok?'':' Synchronisation indisponible pour le moment : la liste est enregistrée sur cet appareil.');
  $('#recipeDone').hidden=false;
};
$('#goShopping').onclick=()=>{$('#recipeDialog').close();document.querySelector('.tab[data-tab="shopping"]').click();window.scrollTo(0,0)};
$('#closeDone').onclick=()=>$('#recipeDialog').close();
$('#otherAppliance').addEventListener('input',e=>{
  profile.otherAppliance=e.target.value.slice(0,60);
  save();renderSuggestions();renderProfile();cloudSaveProfileSoon();
});
$('#shoppingAddForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const input=$('#shoppingName'),name=input.value.trim();
  if(!name)return;
  if(!addShoppingCandidate(name)){msg('Cet article est déjà dans la liste.');input.focus();return}
  input.value='';
  if(!await persistShopping())msg('Article gardé sur cet appareil, mais synchronisation indisponible.');
});
$('#shoppingItems').addEventListener('input',e=>{
  const id=e.target.dataset.shoppingPrice;if(!id)return;
  const item=shoppingList.find(entry=>entry.id===id);if(!item)return;
  item.price=e.target.value;item.priceSrc='manual';item.priceNote='';
  const note=e.target.closest('li').querySelector('.price-note');if(note)note.remove();
  e.target.closest('.shopping-price').classList.remove('auto');
  renderShoppingSummary();
});
$('#shoppingItems').addEventListener('change',async e=>{
  const id=e.target.dataset.shoppingCheck||e.target.dataset.shoppingPrice;if(!id)return;
  const item=shoppingList.find(entry=>entry.id===id);if(!item)return;
  if(e.target.matches('[data-shopping-check]'))item.checked=e.target.checked;
  if(!await persistShopping())msg('Modification gardée sur cet appareil, mais synchronisation indisponible.');
  renderShoppingSummary();
});
$('#shoppingItems').addEventListener('click',async e=>{
  const button=e.target.closest('button[data-shopping-remove]');if(!button)return;
  const rid=button.dataset.shoppingRemove;
  const gone=rid.startsWith('rh-')?shoppingList.filter(item=>item.id===rid||item.id.startsWith('ri-'+rid.slice(3)+'-')).map(item=>item.id):[rid];
  gone.forEach(g=>shoppingDeleted.add(g));
  shoppingList=shoppingList.filter(item=>!gone.includes(item.id));
  renderShoppingList();
  if(!await persistShopping())msg('Modification gardée sur cet appareil, mais synchronisation indisponible.');
});
$('#refreshPrices').onclick=async()=>{
  if(!me){msg('Connecte-toi (onglet Profil) pour récupérer les prix automatiquement.');return}
  const n=shoppingList.filter(i=>i.code&&i.price===''&&i.priceSrc!=='manual').length;
  if(!n){msg('Aucun article à chercher : seuls les produits scannés (avec code-barres) peuvent avoir un prix automatique.');return}
  msg('Recherche des prix…');
  await fillPrices(true);
  msg('Prix mis à jour.');
};
$('#code').addEventListener('change',e=>{const c=e.target.value.trim();if(c)lookup(c)});
$('#list').addEventListener('click',async e=>{
  const b=e.target.closest('button[data-a]');if(!b)return;
  const id=Number(b.dataset.id);if(b.dataset.a==='ics'){rappel(items.find(i=>i.id===id));return}
  if(b.dataset.a==='edit'){openEdit(id);return}
  const kind=b.dataset.a==='eat'?'eat':'out';
  if(sess){try{await cloud.consume(id,kind)}catch(err){msg('Pas de connexion : action non partagée.');return}}
  const removedItem=items.find(item=>Number(item.id)===id);
  if(!removedItem)return;
  kind==='eat'?hist.eaten++:hist.thrown++;
  let suggested=false;
  if((Number(removedItem.qty)||1)>1){removedItem.qty=(Number(removedItem.qty)||1)-1;msg('« '+removedItem.name+' » : il en reste '+removedItem.qty+'.')}
  else{items=items.filter(i=>i.id!==id);done[id]=kind;suggested=addShoppingCandidate(removedItem.name,removedItem.code)}
  save();render();
  if(suggested&&!await persistShopping())msg('Produit proposé dans la liste, mais synchronisation indisponible.');
});
let editId=null;
function setQty(inp,delta){inp.value=Math.min(99,Math.max(1,(Math.round(Number(inp.value))||1)+delta))}
function openEdit(id){
  const it=items.find(i=>Number(i.id)===id);if(!it)return;
  editId=id;
  $('#editName').value=it.name;
  $('#editQty').value=Math.max(1,Number(it.qty)||1);
  $('#editDate').value=/^\d{4}-\d{2}-\d{2}$/.test(String(it.date||''))?it.date:'';
  $('#editStatus').textContent='';
  $('#editDialog').showModal();
}
async function saveEdit(){
  const it=items.find(i=>Number(i.id)===editId);
  if(!it){$('#editDialog').close();return}
  const name=$('#editName').value.trim().slice(0,120),date=$('#editDate').value;
  const qty=Math.min(99,Math.max(1,Math.round(Number($('#editQty').value))||1));
  if(!name){$('#editStatus').textContent='Indique le nom du produit.';return}
  if(sess){
    try{
      await cloud.updateItem(editId,{name,qty,expiry_date:date||null});
      if(it.code&&name!==it.name)cloud.setName(it.code,name).catch(()=>{});
    }catch(err){$('#editStatus').textContent='Pas de connexion : modification non enregistrée. Réessaie.';return}
  }
  if(it.code&&name!==it.name)names[it.code]=name;
  it.name=name;it.date=date;it.qty=qty;
  save();render();$('#editDialog').close();msg('« '+name+' » modifié.');
}
function rappel(i){
  if(!i||!i.date){msg('Ajoute d’abord une date de péremption pour créer un rappel.');return}
  const ymd=d=>d.getFullYear()+String(d.getMonth()+1).padStart(2,'0')+String(d.getDate()).padStart(2,'0');
  const start=new Date(i.date+'T00:00'),end=new Date(start);end.setDate(end.getDate()+1);
  const nom=String(i.name).replace(/[\u0000-\u001f\u007f]/g,' ').replace(/[\\;,]/g,'\\$&');
  const al=(t,txt)=>['BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:'+txt,'TRIGGER:'+t,'END:VALARM'];
  const L=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Mon frigo//FR','BEGIN:VEVENT','UID:frigo-'+Number(i.id)+'@monfrigo',
    'DTSTAMP:'+new Date().toISOString().replace(/[-:]|\.\d+/g,''),'DTSTART;VALUE=DATE:'+ymd(start),'DTEND;VALUE=DATE:'+ymd(end),
    'SUMMARY:À consommer : '+nom,...al('-P1DT15H','À consommer dans 2 jours : '+nom),...al('PT9H','Dernier jour : '+nom),'END:VEVENT','END:VCALENDAR'];
  const url=URL.createObjectURL(new Blob([L.join('\r\n')],{type:'text/calendar'}));
  const a=document.createElement('a');a.href=url;a.download='rappel-frigo.ics';document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
  msg('Rappel prêt : valide l’ajout dans Calendrier.');
}
let rt=null,pullTimer=0;
async function pull(){
  if(!sess||!sb||!me)return;
  const fid=sess;
  if(shopDirty){await persistShopping()}   // d'abord envoyer ce qui n'a pas pu partir
  try{
    const since=new Date(Date.now()-14*864e5);
    const day=since.getFullYear()+'-'+String(since.getMonth()+1).padStart(2,'0')+'-'+String(since.getDate()).padStart(2,'0');
    const [it,stt,nm,sh,ml,mb,iv]=await Promise.all([
      sb.from('frigo_items').select('id,code,name,expiry_date,added_by,qty').eq('fridge_id',fid).is('removed_kind',null),
      sb.rpc('frigo_stats',{p_fridge:fid}),
      sb.from('frigo_product_names').select('code,name').eq('fridge_id',fid),
      sb.from('frigo_shopping').select('id,name,price,checked,created_at,code,price_src,price_note').eq('fridge_id',fid).order('created_at'),
      sb.from('frigo_meals').select('name,day').eq('fridge_id',fid).gte('day',day),
      sb.from('frigo_members').select('user_id,role,frigo_profiles(display_name)').eq('fridge_id',fid),
      sb.from('frigo_invites').select('id,email,expires_at').eq('fridge_id',fid).is('accepted_at',null).gt('expires_at',new Date().toISOString())
    ]);
    const bad=[it,nm,sh,mb].find(r=>r.error);
    if(bad)throw bad.error;
    if(fid!==sess)return;   // on a changé de frigo entre-temps
    takeBackup('avant-synchro',true);
    if(!(mb.data||[]).some(m=>m.user_id===me.id)){   // exclu ou frigo supprimé
      sess='';lsS('frigo_sess','');unsubscribe();load();render();renderShoppingList();renderProfile();
      await loadFridges();const pf=personalFridge();if(pf){await setFridge(pf.id);frigoSay('Tu n’as plus accès à ce frigo : retour à ton frigo perso.');return}
      frigoUi();frigoSay('Tu n’as plus accès à ce frigo.');return;
    }
    invites=iv&&!iv.error?(iv.data||[]):[];
    members={};(mb.data||[]).forEach(m=>{members[m.user_id]={name:(m.frigo_profiles&&m.frigo_profiles.display_name)||'Membre',role:m.role}});
    items=(it.data||[]).map(r=>({id:Number(r.id),code:r.code||'',name:r.name,date:r.expiry_date||'',qty:Math.max(1,Number(r.qty)||1),by:r.added_by||''}));
    const s0=(stt&&!stt.error&&stt.data&&stt.data[0])||{};hist={eaten:Number(s0.eaten)||0,thrown:Number(s0.thrown)||0};
    names={};(nm.data||[]).forEach(r=>{names[r.code]=r.name});
    mealHistory=(ml.data||[]).map(r=>({name:r.name,date:r.day}));
    if(!shopDirty)shoppingList=(sh.data||[]).filter(r=>/^[A-Za-z0-9_.-]{1,60}$/.test(String(r.id))).map(r=>({id:String(r.id),name:String(r.name).slice(0,80),price:r.price==null?'':String(Number(r.price)),checked:r.checked===true,code:r.code||'',priceSrc:r.price_src||'',priceNote:r.price_note||''}));
    save();render();
    fillPrices();
    const typing=document.activeElement&&document.activeElement.closest&&document.activeElement.closest('#shoppingItems');
    if(!typing)renderShoppingList();
    renderSuggestions();
    online=true;frigoUi();
  }catch(e){online=false}
}
function schedulePull(){clearTimeout(pullTimer);pullTimer=setTimeout(pull,250)}
function unsubscribe(){if(rt&&sb){try{sb.removeChannel(rt)}catch(e){}}rt=null}
function subscribe(){
  unsubscribe();
  if(!sess||!sb)return;
  const f='fridge_id=eq.'+sess;
  rt=sb.channel('frigo-'+sess);
  ['frigo_items','frigo_shopping','frigo_product_names','frigo_meals','frigo_members'].forEach(t=>{
    rt.on('postgres_changes',{event:'*',schema:'public',table:t,filter:f},schedulePull);
  });
  rt.subscribe(st=>{
    if(st==='SUBSCRIBED'){online=true;pull()}
    else if(st==='CHANNEL_ERROR'||st==='TIMED_OUT'||st==='CLOSED')online=false;
  });
}
function showDigest(){
  const dlg=$('#digestDialog');if(!dlg||dlg.open)return;
  const rows=items.filter(i=>i.date).map(i=>({i,d:days(i.date)})).filter(x=>x.d<=3).sort((x,y)=>x.d-y.d).slice(0,8);
  const col=d=>d<0?'#ff5b6e':d<=1?'#ff9a3c':d<=3?'#ffd24a':'#4ed08a';
  const big=d=>d<0?'−'+(-d):d===0?'0':String(d);
  const small=d=>d<0?(-d>1?'jours':'jour'):d===0?'jour J':(d>1?'jours':'jour');
  const txt=d=>d<0?`${-d} j de retard`:d===0?'À consommer aujourd’hui':d===1?'À consommer demain':`Dans ${d} jours`;
  $('#digestList').innerHTML=rows.length?rows.map(({i,d})=>`<li class="dg-card" style="--c:${col(d)}"><div class="dg-badge"><span><b>${big(d)}</b><small>${small(d)}</small></span></div><div><span class="dg-name">${esc(i.name)}${(i.qty||1)>1?' ×'+Number(i.qty):''}</span><span class="dg-sub">${txt(d)}</span></div></li>`).join(''):'<li class="dg-empty">Rien ne périme dans les 3 prochains jours. Tout va bien !</li>';
  dlg.showModal();
}
$('#digestClose').onclick=()=>$('#digestDialog').close();
if(navigator.serviceWorker)navigator.serviceWorker.addEventListener('message',e=>{if(e.data&&e.data.type==='resume'){render();showDigest()}});
try{if(/[?&]resume=1\b/.test(location.search)){history.replaceState(null,'',location.pathname);setTimeout(()=>{const go=()=>{render();showDigest()};if(sess&&sb)pull().then(go,go);else go()},1200)}}catch(e){}
function renderBackups(){
  const list=readBackups();const ul=$('#bkList');if(!ul)return;
  $('#bkEmpty').hidden=list.length>0;
  const lab={auto:'Automatique','avant-synchro':'Avant une synchronisation',fermeture:'À la fermeture',manuelle:'Manuelle'};
  ul.innerHTML=list.map((b,i)=>`<li><span><span class="bk-t">${esc(new Date(b.t).toLocaleString('fr-FR',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}))}</span><span class="bk-s">${b.items.length} produit${b.items.length>1?'s':''} · ${b.shopping.length} en courses · ${esc(lab[b.reason]||'Automatique')}</span></span><button type="button" data-bk="${i}">Remettre</button></li>`).join('');
}
async function restoreBackup(i){
  const b=readBackups()[i];if(!b)return;
  takeBackup('avant-restauration',true);
  const key=x=>normalize(x.name)+'|'+(x.date||'');
  const have=new Set(items.map(key));let base=Date.now();let add=[],addShop=0;
  for(const it of b.items){
    if(have.has(key(it)))continue;
    const n={id:base++,code:it.code||'',name:it.name,date:it.date||'',qty:Math.min(99,Math.max(1,Number(it.qty)||1))};
    add.push(n);
  }
  if(sess&&add.length){try{await cloud.addItems(add)}catch(e){msg('Pas de connexion : sauvegarde non remise. Réessaie.');return}}
  items.push(...add);
  for(const e of b.shopping||[]){
    if(shoppingList.some(s=>normalize(s.name)===normalize(e.name)))continue;
    shoppingList.push({id:String(Date.now())+'-'+Math.random().toString(36).slice(2,7),name:String(e.name).slice(0,80),price:e.price==null?'':String(e.price),checked:e.checked===true,code:'',priceSrc:'',priceNote:''});addShop++;
  }
  save();render();renderShoppingList();await persistShopping();
  $('#shMsg').textContent=`Sauvegarde remise : ${add.length} produit${add.length>1?'s':''} et ${addShop} article${addShop>1?'s':''} de courses retrouvé${add.length+addShop>1?'s':''}.`;
}
$('#bkNow').onclick=()=>{takeBackup('manuelle',true);renderBackups();$('#shMsg').textContent='Sauvegarde faite.'};
$('#bkList').addEventListener('click',e=>{const b=e.target.closest('button[data-bk]');if(b&&confirm('Remettre les produits de cette sauvegarde qui manquent aujourd’hui ? Rien ne sera supprimé.'))restoreBackup(Number(b.dataset.bk))});
$('#bkBox').addEventListener('toggle',()=>{if($('#bkBox').open)renderBackups()});
function exportJson(){return JSON.stringify({app:'frigo',v:1,items,done,names,shoppingList})}
async function exporter(){
  const file=new File([exportJson()],'frigo.json',{type:'application/json'});
  try{if(navigator.canShare&&navigator.canShare({files:[file]})){await navigator.share({files:[file],title:'Mon frigo'});return}}
  catch(e){if(e&&e.name==='AbortError')return}
  const url=URL.createObjectURL(file),a=document.createElement('a');
  a.href=url;a.download='frigo.json';document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
  msg('Fichier frigo.json prêt : envoie-le à ta famille.');
}
function fusion(d){
  if(!d||typeof d!=='object'||d.app!=='frigo'||!Array.isArray(d.items)||d.items.length>500){msg('Ce fichier n’est pas un frigo valide.');return}
  const clean=(x,n)=>String(x==null?'':x).replace(/[\u0000-\u001f\u007f<>]/g,'').trim().slice(0,n);
  const okId=x=>/^\d{1,16}$/.test(String(x));
  let add=0,rem=0;const dn=d.done&&typeof d.done==='object'&&!Array.isArray(d.done)?d.done:{};
  for(const id of Object.keys(dn).slice(0,2000)){
    if(!okId(id)||done[id]||(dn[id]!=='eat'&&dn[id]!=='out'))continue;
    done[id]=dn[id];dn[id]==='eat'?hist.eaten++:hist.thrown++;
    const n=items.length;items=items.filter(i=>String(i.id)!==id);if(items.length<n)rem++;
  }
  for(const it of d.items){
    if(!it||typeof it!=='object'||!okId(it.id)||!it.name)continue;
    const date=String(it.date||'');
    const name=clean(it.name,120);
    if(!name||(date&&!/^\d{4}-\d{2}-\d{2}$/.test(date))||done[it.id])continue;
    const id=Number(it.id);
    if(!items.some(i=>Number(i.id)===id)){items.push({id,code:String(it.code||'').replace(/[^A-Za-z0-9_-]/g,'').slice(0,40),name,date,qty:Math.min(99,Math.max(1,Math.round(Number(it.qty))||1))});add++}
  }
  if(Array.isArray(d.shoppingList))for(const entry of d.shoppingList.slice(0,300)){
    if(!entry||typeof entry!=='object')continue;
    const nm=clean(entry.name,80);
    if(!nm||shoppingList.some(item=>normalize(item.name)===normalize(nm)))continue;
    const sid=/^[A-Za-z0-9_.-]{1,60}$/.test(String(entry.id||''))?String(entry.id):Date.now()+'-'+Math.random().toString(36).slice(2,7);
    const pr=Number(entry.price);
    shoppingList.push({id:sid,name:nm,price:entry.price===''||!isFinite(pr)?'':String(Math.min(99999,Math.max(0,pr))),checked:entry.checked===true});
  }
  if(d.names&&typeof d.names==='object'&&!Array.isArray(d.names))for(const k of Object.keys(d.names).slice(0,2000))if(typeof d.names[k]==='string'&&/^[A-Za-z0-9_-]{0,40}$/.test(k))names[k]=clean(d.names[k],120);
  save();render();renderShoppingList();
  msg(add+' produit'+(add>1?'s':'')+' ajouté'+(add>1?'s':'')+', '+rem+' retiré'+(rem>1?'s':'')+'.');
}





setInterval(()=>{if(sess&&!document.hidden)pull()},30000);
function flushNow(){try{save();takeBackup('fermeture',true)}catch(e){}}
document.addEventListener('visibilitychange',()=>{if(document.hidden)flushNow()});
window.addEventListener('pagehide',flushNow);
window.addEventListener('online',()=>{if(shopDirty)persistShopping()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)pull()});
$('#chain').checked=lsG('frigo_chain')!=='0';
$('#chain').onchange=e=>lsS('frigo_chain',e.target.checked?'':'0');
load();renderProfile();render();renderShoppingList();
;
(function(){
  var home=document.getElementById('homeTab'),cv=document.getElementById('homeFx'),ctx=cv.getContext('2d');
  var stage=document.getElementById('hmStage'),tilt=document.getElementById('hmTilt');
  var W=0,H=0,pts=[],raf=0,ptr={x:-999,y:-999},run=false;
  function size(){
    var dpr=Math.min(window.devicePixelRatio||1,2);
    W=home.clientWidth;H=home.clientHeight;
    cv.width=W*dpr;cv.height=H*dpr;ctx.setTransform(dpr,0,0,dpr,0,0);
    var n=Math.max(24,Math.min(70,Math.round(W*H/13000)));
    pts=[];for(var i=0;i<n;i++)pts.push({x:Math.random()*W,y:Math.random()*H,vx:(Math.random()-.5)*.3,vy:-.12-Math.random()*.35,r:Math.random()*1.7+.6});
  }
  function frame(){
    if(!run)return;
    ctx.clearRect(0,0,W,H);
    for(var i=0;i<pts.length;i++){
      var p=pts[i],dx=ptr.x-p.x,dy=ptr.y-p.y,d=Math.sqrt(dx*dx+dy*dy);
      if(d<130){p.x+=dx/d*.9;p.y+=dy/d*.9}
      p.x+=p.vx;p.y+=p.vy;
      if(p.y<-10){p.y=H+10;p.x=Math.random()*W}
      if(p.x<-10)p.x=W+10;if(p.x>W+10)p.x=-10;
      ctx.beginPath();ctx.arc(p.x,p.y,p.r,0,6.283);ctx.fillStyle='rgba(255,255,255,.85)';ctx.shadowBlur=0;ctx.fill();
      ctx.shadowBlur=0;
      for(var j=i+1;j<pts.length;j++){
        var q=pts[j],ex=p.x-q.x,ey=p.y-q.y,dd=ex*ex+ey*ey;
        if(dd<8100){ctx.strokeStyle='rgba(255,255,255,'+(0.55*(1-dd/8100)).toFixed(3)+')';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(q.x,q.y);ctx.stroke()}
      }
    }
    raf=requestAnimationFrame(frame);
  }
  function fx(on){
    run=on&&!document.hidden;cancelAnimationFrame(raf);
    if(run){size();raf=requestAnimationFrame(frame)}
  }
  window.addEventListener('resize',function(){if(!home.hidden)fx(true)});
  document.addEventListener('visibilitychange',function(){if(!home.hidden)fx(true)});

  // Parallaxe + onde tactile
  function move(e){
    var r=home.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
    ptr.x=x;ptr.y=y;
    stage.style.setProperty('--rx',((x/r.width-.5)*22).toFixed(1)+'deg');
    stage.style.setProperty('--ry',((y/r.height-.5)*-18).toFixed(1)+'deg');
  }
  home.addEventListener('pointermove',move);
  home.addEventListener('pointerleave',function(){ptr.x=ptr.y=-999;stage.style.setProperty('--rx','0deg');stage.style.setProperty('--ry','0deg')});
  home.addEventListener('pointerdown',function(e){
    move(e);
    var r=home.getBoundingClientRect(),d=document.createElement('div');
    d.className='hm-rip';d.style.left=(e.clientX-r.left)+'px';d.style.top=(e.clientY-r.top)+'px';
    home.appendChild(d);d.addEventListener('animationend',function(){d.remove()});
    if(navigator.vibrate)try{navigator.vibrate(8)}catch(_){}
  });
  home.addEventListener('pointerup',function(e){if(e.pointerType==='touch'){ptr.x=ptr.y=-999}});

  // Navigation : l'accueil s'affiche seulement sur son onglet
  document.querySelectorAll('.tab').forEach(function(b){
    b.addEventListener('click',function(){
      var on=b.dataset.tab==='home';
      document.body.classList.toggle('on-home',on);
      home.classList.remove('leave');
      home.hidden=!on;
      if(on){try{if(typeof stop==='function')stop()}catch(_){}}
      fx(on);window.scrollTo(0,0);
    });
  });
  document.getElementById('hmEnter').addEventListener('click',function(){
    home.classList.add('leave');
    setTimeout(function(){document.querySelector('.tab[data-tab="fridge"]').click()},420);
  });

  fx(true);
})();
;
// ===== Comptes, frigos partagés (Supabase) =====
const q=x=>document.getElementById(x);
function frigoSay(t){const e=q('shMsg');if(e)e.textContent=t}
// Les messages de l'appli (#msg, onglet frigo) sont recopiés dans Profil
(function(){const src=q('msg');if(src)new MutationObserver(()=>{if(src.textContent)frigoSay(src.textContent)}).observe(src,{childList:true,characterData:true,subtree:true})})();

function frErr(e){
  const m=String((e&&e.message)||e||'');
  if(/Invalid login/i.test(m))return 'Email ou mot de passe incorrect.';
  if(/not confirmed/i.test(m))return 'Confirme d’abord ton email : clique sur le lien reçu par mail.';
  if(/already registered|already been registered/i.test(m))return 'Un compte existe déjà avec cet email : connecte-toi.';
  if(/rate limit|too many|over_email/i.test(m))return 'Trop de tentatives. Réessaie dans quelques minutes.';
  if(/at least|weak/i.test(m))return 'Mot de passe trop court ou trop faible (8 caractères minimum).';
  if(/network|fetch|Failed/i.test(m))return 'Pas de connexion internet. Réessaie.';
  return 'Erreur : '+m;
}
const OTP_ON=false; // passer à true une fois l'envoi d'emails (SMTP) configuré dans Supabase
let acMode='in',lastUid=null,selSig='',inviteText='',lastFridge=null,notifyDays=2,vapidKey=lsG('frigo_vapid');
let storageOk=true;try{localStorage.setItem('__t','1');localStorage.removeItem('__t')}catch(e){storageOk=false}
if(location.protocol==='file:')storageOk=false;
function acRenderMode(){
  q('acNameWrap').hidden=acMode==='in';
  q('acSubmit').textContent=acMode==='in'?'Se connecter':'Créer mon compte';
  q('acToggle').textContent=acMode==='in'?'Pas encore de compte ? En créer un':'Déjà un compte ? Se connecter';
  q('acPass').autocomplete=acMode==='in'?'current-password':'new-password';
  q('acForgot').hidden=acMode!=='in';q('acOtp').hidden=!OTP_ON||acMode!=='in';
}
const curFridge=()=>fridges.find(f=>f.id===sess)||null;
const personalFridge=()=>fridges.find(f=>f.kind==='personal')||null;

function frigoUi(){
  const logged=!!me;
  q('acOut').hidden=logged;q('acIn').hidden=!logged;
  q('acNoLib').hidden=!!sb;q('acForm').hidden=!sb;
  q('acFile').hidden=!!sess;   // le fichier JSON ne sert qu'au frigo local
  q('acStorageWarn').hidden=storageOk;
  const bn=q('acInviteBanner');bn.textContent=inviteText;bn.hidden=!(inviteText&&!logged);
  const badge=q('fridgeBadge'),f=curFridge();
  if(logged&&sess&&f){
    if(f.kind==='personal')badge.textContent='🔒 Mon frigo perso';
    else{const n=Object.keys(members).length;badge.textContent='🔗 Frigo partagé « '+f.name+' »'+(n>1?' · '+n+' membres':'')}
    badge.hidden=false;
  }else badge.hidden=true;
  if(!logged)return;
  q('acWho').textContent='Connecté : '+(meName||me.email||'');
  if(q('acNotif').open)ntRefresh();
  const sig=JSON.stringify(fridges.map(x=>[x.id,x.name]))+'|'+sess;
  if(sig!==selSig){
    selSig=sig;
    const sel=q('acFridgeSel');
    sel.innerHTML=fridges.map(x=>'<option value="'+x.id+'">'+(x.kind==='personal'?'🔒 Mon frigo perso':esc(x.name)+(x.role==='owner'?' (propriétaire)':''))+'</option>').join('');
    sel.value=sess;
  }
  q('acFridgeBox').hidden=!(sess&&f);
  const personal=!!(f&&f.kind==='personal');
  q('acPersonalNote').hidden=!personal;q('acShared').hidden=personal;
  if(sess&&f&&!personal){
    q('shCode').textContent=f.invite_code||'';
    const isOwner=f.role==='owner';
    q('acOwnerTools').hidden=!isOwner;
    q('acMembers').innerHTML=Object.entries(members).map(([id,m])=>{
      const you=id===me.id;
      return '<div class="ac-member"><span>'+esc(m.name)+(you?' <small>(toi)</small>':'')+(m.role==='owner'?' <small>propriétaire</small>':'')+'</span>'+(isOwner&&!you?'<button type="button" data-kick="'+id+'">Retirer</button>':'')+'</div>';
    }).join('');
    q('acInvites').innerHTML=invites.map(v=>'<div class="ac-member"><span>'+esc(v.email)+' <small>en attente</small></span><button type="button" data-cancel="'+v.id+'">Annuler</button></div>').join('');
    q('acLeave').textContent=isOwner?'Supprimer ce frigo':'Quitter ce frigo';
  }
  stateUi();
}
function stateUi(){
  const st=q('shState');if(!st)return;
  st.classList.toggle('off',!online);
  st.lastChild.textContent=!me?'':(sess?(online?'Connecté · en direct':'Hors connexion'):'Connecté');
}
setInterval(stateUi,3000);

async function loadFridges(){
  if(!sb||!me){fridges=[];return}
  try{
    const {data,error}=await sb.from('frigo_members').select('role,frigo_fridges(id,name,invite_code,owner_id,kind)').eq('user_id',me.id);
    if(error)throw error;
    fridges=(data||[]).filter(m=>m.frigo_fridges).map(m=>({...m.frigo_fridges,role:m.role})).sort((a,b)=>(a.kind==='personal'?0:1)-(b.kind==='personal'?0:1)||a.name.localeCompare(b.name,'fr'));
    lsS('frigo_fridges_cache',JSON.stringify(fridges));
  }catch(e){
    try{fridges=JSON.parse(lsG('frigo_fridges_cache')||'[]')}catch(_){fridges=[]}
  }
}
async function loadProfileCloud(){
  try{
    const {data}=await sb.from('frigo_profiles').select('display_name,appliances,other_appliance,last_fridge,notify_days').eq('id',me.id).maybeSingle();
    if(!data)return;
    meName=data.display_name||'';lastFridge=data.last_fridge||null;notifyDays=data.notify_days==null?2:Number(data.notify_days);
    const ok=['hob','oven','microwave','blender','airFryer','riceCooker','multiCooker','other'];
    if((data.appliances&&data.appliances.length)||data.other_appliance){
      profile={appliances:data.appliances.filter(v=>ok.includes(v)),otherAppliance:String(data.other_appliance||'').slice(0,60)};
      save();renderProfile();renderSuggestions();
    }else if(profile.appliances.length||profile.otherAppliance)cloudSaveProfile();
  }catch(e){}
}
function cloudSaveProfile(){
  if(!sb||!me)return;
  sb.from('frigo_profiles').update({appliances:profile.appliances,other_appliance:profile.otherAppliance}).eq('id',me.id).then(()=>{},()=>{});
}
let profTimer=0;
function cloudSaveProfileSoon(){clearTimeout(profTimer);profTimer=setTimeout(cloudSaveProfile,700)}

async function setFridge(id,explicit){
  id=id||'';
  if(id===sess&&(id===''||rt))return;
  lastFridge=id||null;
  if(sb&&me)sb.from('frigo_profiles').update({last_fridge:lastFridge}).eq('id',me.id).then(()=>{},()=>{});
  unsubscribe();
  sess=id;lsS('frigo_sess',sess);members={};
  load();render();renderShoppingList();renderProfile();
  if(sess){await pull();subscribe()}
  selSig='';frigoUi();
}
async function onSession(session){
  me=session?session.user:null;
  if(!me){
    if(lastUid)try{Object.keys(localStorage).filter(k=>k.indexOf('frigo_s_')===0||k==='frigo_fridges_cache'||k==='frigo_vapid').forEach(k=>localStorage.removeItem(k))}catch(_){}
    lastUid=null;unsubscribe();fridges=[];members={};meName='';lastFridge=null;lsS('frigo_pref','');
    if(sess){sess='';lsS('frigo_sess','')}
    load();render();renderShoppingList();renderProfile();selSig='';frigoUi();showInvite();return;
  }
  if(lastUid===me.id)return;
  lastUid=me.id;
  meName=(me.user_metadata&&me.user_metadata.display_name)||'';
  frigoUi();
  await Promise.all([loadProfileCloud(),loadFridges()]);
  const tok=lsG('frigo_invite');
  if(tok&&sb){
    const {data:fid,error}=await sb.rpc('frigo_accept_invite',{p_token:tok});
    if(!error&&fid){lsS('frigo_invite','');inviteText='';await loadFridges();sess=fid;lsS('frigo_sess',sess);frigoSay('Invitation acceptée : tu as rejoint le frigo.')}
    else if(error&&/invite_invalid/.test(error.message)){lsS('frigo_invite','');inviteText='';frigoSay('Cette invitation n’est plus valable. Demande-en une nouvelle à la personne qui t’a invité.')}
  }
  if(!personalFridge()&&navigator.onLine!==false){
    try{await sb.rpc('frigo_ensure_personal');await loadFridges()}catch(e){}
  }
  // Le frigo local de cet appareil rejoint le frigo perso du premier compte qui s'y connecte
  const per=personalFridge(),claimed=lsG('frigo_local_claimed');
  if(per&&(!claimed||claimed===me.id)){
    try{await uploadLocalFridge(per.id);lsS('frigo_local_claimed',me.id)}catch(e){}
  }
  if(fridges.length&&!fridges.some(f=>f.id===sess)){
    const pick=fridges.find(f=>f.id===lastFridge)||personalFridge()||fridges[0];
    sess=pick.id;lsS('frigo_sess',sess);
  }
  load();render();renderShoppingList();renderProfile();
  if(sess){await pull();subscribe()}
  selSig='';frigoUi();ntPromptRefresh();
}

q('acForm').addEventListener('submit',e=>e.preventDefault());
q('acToggle').onclick=()=>{acMode=acMode==='in'?'up':'in';acRenderMode();frigoSay('')};
q('acSubmit').onclick=async()=>{
  if(!sb){frigoSay('Comptes indisponibles : vérifie ta connexion internet.');return}
  const email=q('acEmail').value.trim(),pass=q('acPass').value;
  if(!/^\S+@\S+\.\S+$/.test(email)){frigoSay('Entre une adresse email valide.');return}
  if(pass.length<8){frigoSay('Mot de passe : 8 caractères minimum.');return}
  frigoSay(acMode==='in'?'Connexion…':'Création du compte…');
  if(acMode==='up'){
    const name=q('acName').value.trim().slice(0,40)||email.split('@')[0];
    const back=location.protocol.startsWith('http')?location.origin+location.pathname:undefined;
    const {data,error}=await sb.auth.signUp({email,password:pass,options:{data:{display_name:name},emailRedirectTo:back}});
    if(error){frigoSay(frErr(error));return}
    if(!data.session){frigoSay('Compte créé. Clique sur le lien reçu par email pour le confirmer, puis connecte-toi ici.');acMode='in';acRenderMode();return}
  }else{
    const {error}=await sb.auth.signInWithPassword({email,password:pass});
    if(error){frigoSay(frErr(error));return}
  }
  q('acPass').value='';frigoSay('Connecté.');
};

// Connexion par code reçu par email (sans mot de passe)
let otpEmail='',otpWait=0;
q('acOtp').onclick=async()=>{
  if(!sb){frigoSay('Comptes indisponibles : vérifie ta connexion internet.');return}
  const email=q('acEmail').value.trim();
  if(!/^\S+@\S+\.\S+$/.test(email)){frigoSay('Entre ton email ci-dessus, puis reclique sur « Recevoir un code par email ».');return}
  if(Date.now()<otpWait){frigoSay('Patiente quelques secondes avant de redemander un code.');return}
  otpWait=Date.now()+30000;frigoSay('Envoi du code…');
  const {error}=await sb.auth.signInWithOtp({email,options:{shouldCreateUser:false}});
  if(error){otpWait=0;frigoSay(/signups not allowed|not found/i.test(String(error.message))?'Aucun compte avec cet email : crée d’abord ton compte.':frErr(error));return}
  otpEmail=email;q('acOtpBox').hidden=false;q('acCode').value='';q('acCode').focus();
  frigoSay('Code envoyé à '+email+'. Regarde tes mails (et les indésirables), puis recopie le code ici.');
};
q('acCodeOk').onclick=async()=>{
  const token=q('acCode').value.replace(/\D/g,'');
  if(!otpEmail||token.length<6){frigoSay('Recopie le code reçu par email.');return}
  frigoSay('Vérification…');
  const {error}=await sb.auth.verifyOtp({email:otpEmail,token,type:'email'});
  if(error){frigoSay('Code incorrect ou expiré. Redemande-en un nouveau.');return}
  q('acCode').value='';q('acOtpBox').hidden=true;frigoSay('Connecté.');
};
q('acCode').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();q('acCodeOk').click()}});
q('acForgot').onclick=async()=>{
  const email=q('acEmail').value.trim();
  if(!/^\S+@\S+\.\S+$/.test(email)){frigoSay('Entre ton email ci-dessus, puis reclique sur « Mot de passe oublié ».');return}
  const back=location.protocol.startsWith('http')?location.origin+location.pathname:undefined;
  const {error}=await sb.auth.resetPasswordForEmail(email,{redirectTo:back});
  frigoSay(error?frErr(error):'Email envoyé : suis le lien pour choisir un nouveau mot de passe.');
};
q('acLogout').onclick=async()=>{
  if(!confirm('Te déconnecter ? Tes frigos partagés restent dans ton compte.'))return;
  await sb.auth.signOut();frigoSay('Déconnecté.');
};
q('acFridgeSel').onchange=e=>setFridge(e.target.value,true);

async function uploadLocalFridge(fid){
  let d={};try{d=JSON.parse(lsG('frigo')||'{}')}catch(e){}
  const its=(d.items||[]).filter(i=>i&&i.id&&i.name);
  if(its.length){const {error}=await sb.from('frigo_items').upsert(its.map(i=>itemRow(fid,i)),{onConflict:'fridge_id,id',ignoreDuplicates:true});if(error)throw error}
  const nm=Object.entries(d.names||{}).filter(([k,v])=>nk(k)&&typeof v==='string').map(([k,v])=>({fridge_id:fid,code:nk(k),name:v.slice(0,120)}));
  if(nm.length){const {error}=await sb.from('frigo_product_names').upsert(nm,{onConflict:'fridge_id,code'});if(error)throw error}
  const sh=(d.shoppingList||[]).filter(e=>e&&e.name&&e.id).map(e=>shopRow(fid,e));
  if(sh.length){const {error}=await sb.from('frigo_shopping').upsert(sh,{onConflict:'fridge_id,id'});if(error)throw error}
}
q('acCreate').onclick=async()=>{
  if(!sb||!me)return;
  const name=q('acFridgeName').value.trim().slice(0,40)||'Mon frigo';
  frigoSay('Création…');
  const {data:fid,error}=await sb.rpc('frigo_create',{p_name:name});
  if(error){frigoSay(frErr(error));return}
  await loadFridges();await setFridge(fid);
  q('acFridgeName').value='';q('acNew').open=false;
  frigoSay('Frigo « '+name+' » créé. Donne le code d’invitation à tes proches.');
};
q('shJoin').onclick=async()=>{
  if(!sb||!me)return;
  const c=q('f-code').value.trim().toUpperCase().replace(/[^A-Z0-9]/g,'');
  if(c.length<8){frigoSay('Le code contient 8 caractères.');return}
  frigoSay('Connexion…');
  const {data:fid,error}=await sb.rpc('frigo_join',{p_code:c});
  if(error){frigoSay(/too_many_attempts/.test(error.message)?'Trop d’essais : réessaie dans quelques minutes.':/code_not_found/.test(error.message)?'Code introuvable. Vérifie-le avec la personne qui l’a créé.':frErr(error));return}
  if(!fid){frigoSay('Code introuvable. Vérifie-le avec la personne qui l’a créé.');return}
  await loadFridges();await setFridge(fid);
  q('f-code').value='';q('acNew').open=false;frigoSay('Frigo rejoint.');
};
q('shCopy').onclick=()=>{
  const f=curFridge();if(!f)return;
  (navigator.clipboard?navigator.clipboard.writeText(f.invite_code):Promise.reject()).then(()=>frigoSay('Code copié.')).catch(()=>frigoSay('Ton code : '+f.invite_code));
};
q('shShareCode').onclick=()=>{
  const f=curFridge();if(!f)return;
  const t='Rejoins mon frigo partagé « '+f.name+' » : ouvre l’appli Mon frigo > Profil, crée ton compte, puis entre le code '+f.invite_code+' dans « Rejoindre ».';
  if(navigator.share)navigator.share({title:'Mon frigo',text:t}).catch(()=>{});
  else if(navigator.clipboard)navigator.clipboard.writeText(t).then(()=>frigoSay('Message copié.'));
};
q('acRename').onclick=async()=>{
  const f=curFridge();if(!f)return;
  const n=(prompt('Nouveau nom du frigo',f.name)||'').trim().slice(0,40);
  if(!n||n===f.name)return;
  const {error}=await sb.from('frigo_fridges').update({name:n}).eq('id',f.id);
  if(error){frigoSay(frErr(error));return}
  await loadFridges();frigoUi();frigoSay('Frigo renommé.');
};
q('acNewCode').onclick=async()=>{
  const f=curFridge();if(!f)return;
  if(!confirm('Générer un nouveau code ? L’ancien ne fonctionnera plus pour rejoindre le frigo (les membres actuels restent).'))return;
  const {error}=await sb.rpc('frigo_new_code',{fid:f.id});
  if(error){frigoSay(frErr(error));return}
  await loadFridges();frigoUi();frigoSay('Nouveau code créé.');
};
q('acMembers').onclick=async e=>{
  const b=e.target.closest('button[data-kick]');if(!b)return;
  const f=curFridge();if(!f)return;
  const m=members[b.dataset.kick];
  if(!confirm('Retirer '+(m?m.name:'ce membre')+' du frigo ?'))return;
  const {error}=await sb.from('frigo_members').delete().eq('fridge_id',f.id).eq('user_id',b.dataset.kick);
  if(error){frigoSay(frErr(error));return}
  await pull();frigoSay('Membre retiré.');
};
q('acLeave').onclick=async()=>{
  const f=curFridge();if(!f||f.kind==='personal')return;
  if(f.role==='owner'){
    if(Object.keys(members).length>1){frigoSay('Tu es propriétaire : retire d’abord les autres membres, ou supprime le frigo une fois seul.');return}
    if(!confirm('Supprimer définitivement « '+f.name+' » et tout son contenu ?'))return;
    const {error}=await sb.from('frigo_fridges').delete().eq('id',f.id);
    if(error){frigoSay(frErr(error));return}
  }else{
    if(!confirm('Quitter « '+f.name+' » ? Tu retrouveras ton frigo perso.'))return;
    const {error}=await sb.from('frigo_members').delete().eq('fridge_id',f.id).eq('user_id',me.id);
    if(error){frigoSay(frErr(error));return}
  }
  await loadFridges();await setFridge((personalFridge()||{}).id||'');frigoSay('Frigo quitté.');
};

q('acInvite').onclick=async()=>{
  const f=curFridge();if(!f||!sb||!me)return;
  const email=q('acInvEmail').value.trim().toLowerCase();
  if(!/^\S+@\S+\.\S+$/.test(email)){frigoSay('Entre une adresse email valide.');return}
  if(!location.protocol.startsWith('http')){frigoSay('Le lien ne marchera qu’une fois l’appli en ligne (Netlify). Mets-la en ligne puis réessaie.');return}
  const {data,error}=await sb.from('frigo_invites').insert({fridge_id:f.id,email}).select('token').single();
  if(error){frigoSay(frErr(error));return}
  const link=location.origin+location.pathname+'?invite='+data.token;
  const sujet=(meName||'Un proche')+' t’invite à rejoindre le frigo « '+f.name+' »';
  const corps='Salut !\n\nJe t’invite à partager mon frigo « '+f.name+' » dans l’appli Mon frigo. Ouvre ce lien, crée ton compte (ou connecte-toi) et tu y auras accès :\n\n'+link+'\n\nLe lien est valable 7 jours et ne marche qu’une fois.';
  q('acInvEmail').value='';
  try{if(navigator.clipboard)navigator.clipboard.writeText(link).catch(()=>{})}catch(e){}
  await pull();
  frigoSay('Invitation prête pour '+email+'. Si ton appli de mail ne s’ouvre pas, le lien est copié : colle-le dans un message.');
  location.href='mailto:'+encodeURIComponent(email)+'?subject='+encodeURIComponent(sujet)+'&body='+encodeURIComponent(corps);
};
q('acInvites').onclick=async e=>{
  const b=e.target.closest('button[data-cancel]');if(!b)return;
  const {error}=await sb.from('frigo_invites').delete().eq('id',b.dataset.cancel);
  if(error){frigoSay(frErr(error));return}
  await pull();frigoSay('Invitation annulée.');
};
// Lien d'invitation reçu : on garde le jeton le temps de créer le compte / se connecter
try{
  const u=new URL(location.href),t=u.searchParams.get('invite');
  if(t&&/^[A-Za-z0-9]{20,64}$/.test(t)){lsS('frigo_invite',t);u.searchParams.delete('invite');history.replaceState(null,'',u.pathname+u.search+u.hash)}
}catch(e){}
async function showInvite(){
  const t=lsG('frigo_invite');if(!t||!sb)return;
  try{
    const {data,error}=await sb.rpc('frigo_invite_info',{p_token:t});
    if(error)throw error;
    const r=data&&data[0];
    if(!r){lsS('frigo_invite','');inviteText='';frigoUi();frigoSay('Cette invitation n’est plus valable. Demande-en une nouvelle à la personne qui t’a invité.');return}
    inviteText=(r.inviter_name||'Un proche')+' t’invite à rejoindre le frigo « '+r.fridge_name+' ». Crée ton compte ou connecte-toi pour y accéder.';
  }catch(e){inviteText='Tu as une invitation à rejoindre un frigo partagé. Crée ton compte ou connecte-toi pour y accéder.'}
  acMode='up';acRenderMode();frigoUi();
  const tab=document.querySelector('.tab[data-tab="profile"]');if(tab)tab.click();
}

// ===== Notifications (résumé du matin) =====
const ntSupported=()=>('serviceWorker' in navigator)&&('PushManager' in window)&&('Notification' in window)&&window.isSecureContext;
const isIOS=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const isStandalone=(window.matchMedia&&window.matchMedia('(display-mode: standalone)').matches)||navigator.standalone===true;
function b64ToU8(b){const p='='.repeat((4-b.length%4)%4),r=atob((b+p).replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(r,c=>c.charCodeAt(0))}
async function ntGetSub(){
  if(!ntSupported())return null;
  try{const reg=await navigator.serviceWorker.getRegistration();return reg?await reg.pushManager.getSubscription():null}catch(e){return null}
}
async function ntRefresh(){
  const st=q('ntStatus'),btn=q('ntToggle'),test=q('ntTest');
  q('ntDays').value=String(notifyDays);
  if(!ntSupported()){
    btn.hidden=true;test.hidden=true;
    st.textContent=isIOS&&!isStandalone?'Sur iPhone et iPad, ajoute d’abord l’appli à l’écran d’accueil (bouton Partager > Sur l’écran d’accueil), puis ouvre-la depuis son icône et reviens ici.':(window.isSecureContext?'Ce navigateur ne gère pas les notifications.':'Les notifications demandent l’adresse web sécurisée (https) de l’appli.');
    return;
  }
  if(Notification.permission==='denied'){btn.hidden=true;test.hidden=true;st.textContent='Les notifications sont bloquées pour cette appli : autorise-les dans les réglages de ton appareil.';return}
  btn.hidden=false;
  const sub=await ntGetSub();
  if(sub){st.textContent='Activées sur cet appareil.';btn.textContent='Désactiver sur cet appareil';test.hidden=false}
  else{st.textContent='Désactivées sur cet appareil.';btn.textContent='Activer les notifications';test.hidden=true}
}
// Invitation à activer les notifications (le navigateur exige un geste de l'utilisateur : un bouton ici)
async function ntPromptRefresh(){
  const box=q('ntPrompt');if(!box)return;
  box.hidden=true;
  try{
    if(!me||!sb)return;
    if(lsG('frigo_nt_skip'))return;      // déjà répondu (Activer ou Plus tard) : on ne le remontre plus
    if(!ntSupported()){
      if(isIOS&&!isStandalone){
        q('ntPromptTitle').textContent='Pour recevoir les notifications';
        q('ntPromptText').textContent='Sur iPhone : touche Partager, puis « Sur l’écran d’accueil », et ouvre l’appli depuis son icône.';
        q('ntPromptYes').hidden=true;box.hidden=false;
      }
      return;
    }
    if(Notification.permission!=='default')return;  // déjà accepté ou bloqué
    if(await ntGetSub())return;
    q('ntPromptTitle').textContent='Un résumé chaque matin';
    q('ntPromptText').textContent='Reçois les produits à consommer en premier, sans ouvrir l’appli.';
    q('ntPromptYes').hidden=false;box.hidden=false;
  }catch(e){}
}
q('ntPromptYes').onclick=async()=>{lsS('frigo_nt_skip','1');q('ntPrompt').hidden=true;q('ntToggle').click()};
q('ntPromptNo').onclick=()=>{lsS('frigo_nt_skip','1');q('ntPrompt').hidden=true;msg('Tu pourras activer les notifications plus tard dans Profil.')};
q('acNotif').addEventListener('toggle',()=>{if(q('acNotif').open)ntRefresh()});
q('ntToggle').onclick=async()=>{
  if(!sb||!me||!ntSupported())return;
  const askP=Notification.permission==='default'?Notification.requestPermission():Promise.resolve(Notification.permission);
  try{
    const cur=await ntGetSub();
    if(cur){
      const ep=cur.endpoint;
      try{await cur.unsubscribe()}catch(e){}
      await sb.from('frigo_push_subs').delete().eq('endpoint',ep);
      frigoSay('Notifications désactivées sur cet appareil.');ntRefresh();return;
    }
    const perm=await askP;
    if(perm!=='granted'){frigoSay('Autorisation refusée : active les notifications pour cette appli dans les réglages.');ntRefresh();return}
    if(!vapidKey){
      const {data,error}=await sb.functions.invoke('frigo-notify',{body:{action:'key'}});
      if(error||!data||!data.publicKey)throw (error||new Error('clé indisponible'));
      vapidKey=data.publicKey;lsS('frigo_vapid',vapidKey);
    }
    const reg=await navigator.serviceWorker.register('sw.js');
    await navigator.serviceWorker.ready;
    let sub=await reg.pushManager.getSubscription();
    if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64ToU8(vapidKey)});
    const j=sub.toJSON();
    const {error:e2}=await sb.rpc('frigo_push_register',{p_endpoint:j.endpoint,p_p256dh:j.keys.p256dh,p_auth:j.keys.auth});
    if(e2)throw e2;
    frigoSay('Notifications activées. Touche « Envoyer une notification de test » pour vérifier.');
  }catch(e){frigoSay('Activation impossible : '+((e&&e.message)||'erreur')+'.')}
  ntRefresh();ntPromptRefresh();
};
q('ntTest').onclick=async()=>{
  if(!sb||!me)return;
  frigoSay('Envoi du test…');
  const {data,error}=await sb.functions.invoke('frigo-notify',{body:{action:'test'}});
  if(error){frigoSay('Test impossible : '+(error.message||'erreur'));return}
  frigoSay(data&&data.sent?'Test envoyé : la notification arrive dans quelques secondes.':'Rien n’a pu être envoyé : désactive puis réactive les notifications sur cet appareil.');
};
q('ntDays').onchange=async e=>{
  notifyDays=Number(e.target.value);
  if(!sb||!me)return;
  const {error}=await sb.from('frigo_profiles').update({notify_days:notifyDays}).eq('id',me.id);
  frigoSay(error?frErr(error):'Réglage enregistré.');
};

// Envoi / réception de fichier (frigo local)
q('shSend').onclick=()=>exporter();
q('shImport').onclick=()=>q('shFile').click();
q('shFile').onchange=e=>{
  const f=e.target.files&&e.target.files[0];e.target.value='';if(!f)return;
  if(f.size>1048576){frigoSay('Fichier trop gros (1 Mo maximum).');return}
  f.text().then(t=>{let d;try{d=JSON.parse(t)}catch(_){frigoSay('Ce fichier n’est pas un frigo valide.');return}fusion(d)}).catch(()=>frigoSay('Lecture du fichier impossible.'));
};

document.addEventListener('visibilitychange',()=>{if(!document.hidden&&sess&&sb&&me&&!rt)subscribe()});
window.addEventListener('online',()=>{if(sess&&me){pull();subscribe()}});

// Démarrage
let pwShown=false;
function openPwDialog(session){
  if(pwShown)return;pwShown=true;
  const d=q('pwDialog');q('pwUser').value=(session&&session.user&&session.user.email)||'';q('pwNew').value='';q('pwMsg').textContent='';
  try{d.showModal()}catch(_){d.setAttribute('open','')}
  try{history.replaceState(null,'',location.pathname)}catch(_){}
}
q('pwForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const p=q('pwNew').value;
  if(p.length<8){q('pwMsg').textContent='8 caractères minimum.';return}
  q('pwMsg').textContent='Enregistrement…';
  const {error}=await sb.auth.updateUser({password:p});
  if(error){q('pwMsg').textContent=frErr(error);return}
  q('pwMsg').textContent='Mot de passe mis à jour.';
  setTimeout(()=>{try{q('pwDialog').close()}catch(_){q('pwDialog').removeAttribute('open')}frigoSay('Mot de passe mis à jour.')},900);
});

takeBackup('ouverture',true);
acRenderMode();frigoUi();
if(sb){
  sb.auth.onAuthStateChange((ev,session)=>{
    if(ev==='TOKEN_REFRESHED')return;
    if(ev==='PASSWORD_RECOVERY'||(RECOVERY&&session)){setTimeout(()=>openPwDialog(session),300)}
    setTimeout(()=>onSession(session),0);
  });
}
