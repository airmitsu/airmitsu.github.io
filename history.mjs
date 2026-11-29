const storageKey='tribrach-results-v1';
const fields=['score','seconds','centering','angle'];

function readHistory(storage) {
  try {
    const saved=JSON.parse(storage.getItem(storageKey));
    return Array.isArray(saved)?saved.filter(entry=>entry && fields.every(field=>
      Number.isFinite(entry[field]) && entry[field]>=0)):[];
  } catch {
    return [];
  }
}

export function createHistory(storage) {
  let records=readHistory(storage);
  return {
    get records() { return records; },
    add(entry) {
      records=[...records,entry];
      try {
        storage.setItem(storageKey,JSON.stringify(records));
        return true;
      } catch {
        return false;
      }
    }
  };
}

export function summarize(records) {
  if(!records.length) return null;
  const recent=records.slice(-10).reverse();
  const average=recent.reduce((sum,entry)=>sum+entry.score,0)/recent.length;
  const deviation=Math.sqrt(recent.reduce((sum,entry)=>sum+(entry.score-average)**2,0)/recent.length);
  const extrema=Object.fromEntries(fields.map(field=>[
    field,records.reduce(([min,max],entry)=>[Math.min(min,entry[field]),Math.max(max,entry[field])],
      [Infinity,-Infinity])
  ]));
  return {recent,average,latestDeviation:deviation?50+10*(recent[0].score-average)/deviation:50,extrema};
}
