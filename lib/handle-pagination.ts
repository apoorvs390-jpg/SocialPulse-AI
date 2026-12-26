// Page size bounds a single response, not the number of saved handles.
export const HANDLE_PAGE_SIZE=50;
export function pageNumber(value:string|null):number {
  const n=Number(value??0);
  return Number.isSafeInteger(n)&&n>=0&&n<=2147483647?n:0;
}
export function lastPage(count:number,size=HANDLE_PAGE_SIZE):number{
  return Math.max(0,Math.ceil(count/size)-1);
}
export function searchText(value:string|null):string{
  return (value??'').trim().slice(0,200);
}
export function hasNextPage(page:number,count:number,size=HANDLE_PAGE_SIZE):boolean{
  return page<lastPage(count,size);
}
