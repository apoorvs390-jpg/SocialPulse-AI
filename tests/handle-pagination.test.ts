import test from 'node:test';
import assert from 'node:assert/strict';
import {HANDLE_PAGE_SIZE,lastPage,pageNumber,searchText,hasNextPage} from '../lib/handle-pagination';

test('directories have no 500 or 5000 handle cutoff',()=>{
  assert.equal(HANDLE_PAGE_SIZE,50);
  for(const total of [501,5001,100001]){
    const end=lastPage(total);
    assert.equal(end*50+1,total);
    assert.equal(hasNextPage(end-1,total),true);
    assert.equal(hasNextPage(end,total),false);
    assert.equal(pageNumber(String(end)),end);
  }
});
test('page boundaries and invalid inputs',()=>{
  assert.equal(lastPage(0),0);
  assert.equal(lastPage(50),0);
  assert.equal(lastPage(51),1);
  for(const value of [null,'nan','-1','1.5','Infinity','2147483648','1e100']){
    assert.equal(pageNumber(value),0);
  }
});
test('search accepts Unicode, account identifiers and literal punctuation',()=>{
  assert.equal(searchText('  उत्तर प्रदेश  '),'उत्तर प्रदेश');
  assert.equal(searchText(' @news.example '),'@news.example');
  assert.equal(searchText("a,%_()'"),"a,%_()'");
  assert.equal(searchText('a'.repeat(250)).length,200);
});
