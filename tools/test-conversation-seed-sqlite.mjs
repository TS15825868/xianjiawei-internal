import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {dedupePlanStatement,verifyDedupePlan,safeTopicId} from './conversation-seed-scope.mjs';

const bankUrl=new URL('../assets/data/social-conversation-topic-bank-current.json',import.meta.url);
const sqlUrl=new URL('../docs/conversation-seed-protected-dedupe-indexes.sql',import.meta.url);
const builder=fileURLToPath(new URL('./build-conversation-draft-seed.mjs',import.meta.url));
const python=`
import json, sqlite3, sys
payload=json.load(sys.stdin)
sql=payload["seedSql"]
db=sqlite3.connect(":memory:")
db.executescript(sql.split("INSERT INTO social_posts(")[0])
try:
    db.execute(payload["explain"]).fetchall()
    raise AssertionError("Must fail closed before migration")
except sqlite3.OperationalError as e:
    assert "no such index" in str(e), str(e)
db.executescript(payload["indexes"])
details=[dict(detail=r[3]) for r in db.execute(payload["explain"])]
assert len([r for r in details if r["detail"].startswith("SEARCH existing")])==2,details
target=payload["target"]
def seed(): db.executescript(sql)
def existing():
    return db.execute("SELECT title,copy,category,image_alt,image_approved FROM social_posts WHERE id=?",(target,)).fetchone()
seed()
original=existing()
assert original[3]==payload["alt"],original
db.execute("UPDATE social_posts SET image_alt='', image_approved=0 WHERE id=?",(target,))
seed()
assert existing()[3]==payload["alt"],existing()
db.execute("UPDATE social_posts SET image_alt='', image_approved=1 WHERE id=?",(target,))
seed()
assert existing()[3:]==("",1),existing()
db.execute("UPDATE social_posts SET image_alt='既有圖說', image_approved=0 WHERE id=?",(target,))
seed()
assert existing()[3]=="既有圖說",existing()
db.execute("DELETE FROM social_posts WHERE id=?",(target,))
for status in ('published','scheduled','approved','manual_required'):
    for kind in ('title','copy'):
        title=("  "+original[0]+"  ") if kind=='title' else '無關標題'
        copy=("  "+original[1]+"  ") if kind=='copy' else '無關文案'
        db.execute("INSERT INTO social_posts(id,status,title,copy) VALUES (?,?,?,?)",("protected",status,title,copy))
        seed()
        assert existing() is None,(status,kind)
        db.execute("DELETE FROM social_posts WHERE id='protected'")
print(json.dumps({"results":details}))
`;

test('compiled SQLite scans are bounded, real seed retains duplicate protections, and alt-only fills blank unapproved drafts',()=>{
  const current=JSON.parse(fs.readFileSync(bankUrl,'utf8'));
  const before=structuredClone(current);
  const ix=before.topics.findIndex(t=>t.imageAlt?.trim());
  assert.ok(ix>=0);
  const row=current.topics[ix],target='XJW-CONV-'+safeTopicId(row.id);
  before.topics[ix].imageAlt='之前的替代文字';
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'conversation-seed-fixture-'));
  try{
    const previous=path.join(dir,'previous.json'),plan=path.join(dir,'plan.json');
    fs.writeFileSync(previous,JSON.stringify(before));
    const seedSql=execFileSync(process.execPath,[builder,'--previous',previous,'--plan',plan],{encoding:'utf8'});
    assert.deepEqual(JSON.parse(fs.readFileSync(plan,'utf8')).changedIds,[target]);
    const reply=JSON.parse(execFileSync('python3',['-c',python],{encoding:'utf8',input:JSON.stringify({
      seedSql,explain:dedupePlanStatement(),indexes:fs.readFileSync(sqlUrl,'utf8'),target,alt:row.imageAlt
    })}));
    assert.deepEqual(verifyDedupePlan(reply),{boundedDuplicateLookups:2});
    assert.throws(()=>verifyDedupePlan({results:reply.results.map(r=>({...r,detail:r.detail.replace('<expr>=?','status=?')}))}));
    assert.throws(()=>verifyDedupePlan({results:[...reply.results,{detail:'SCAN existing'}]}));
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
