import {test,expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {readFileSync,mkdirSync} from 'node:fs';
import {db,ownerId} from '../src/lib/store';
const createdFolders:string[]=[];
test.afterAll(()=>{for(const id of createdFolders)db.prepare('DELETE FROM folders WHERE id=? AND owner_id=?').run(id,ownerId);});
const key=readFileSync('data/access-key.txt','utf8').trim();
test('owner login, responsive overview, settings and folders',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.status()>=500)errors.push(`HTTP ${r.status()}: ${r.url()}`);});
 await page.goto('/');await expect(page.getByRole('heading',{name:'Welcome aboard.'})).toBeVisible();await page.getByLabel('Access key',{exact:true}).fill(key);await page.getByRole('button',{name:'Open my space'}).click();await expect(page.getByRole('heading',{name:'Make room for what matters.'})).toBeVisible();
 const report=await new AxeBuilder({page}).analyze();expect(report.violations).toEqual([]);
 mkdirSync('replica/clone-screens',{recursive:true});await page.setViewportSize({width:1440,height:900});await page.screenshot({path:'replica/clone-screens/S02-desktop.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:'replica/clone-screens/S02-mobile.png',fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 const mobileReport=await new AxeBuilder({page}).analyze();expect(mobileReport.violations).toEqual([]);
 await page.getByRole('button',{name:'Settings',exact:true}).click();await expect(page.getByRole('heading',{name:'Open Harbor on your phone'})).toBeVisible();await expect(page.getByText('Torrent engine connected',{exact:true})).toBeVisible();await page.screenshot({path:'replica/clone-screens/S06-mobile.png',fullPage:true});
 await page.getByRole('button',{name:'My files',exact:true}).click();await page.getByRole('button',{name:'New folder'}).click();await page.getByLabel('Name',{exact:true}).fill('bad/name');await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.getByRole('dialog').getByRole('alert')).toContainText('filename');const folderName=`Test folder ${Date.now()}`;await page.getByLabel('Name',{exact:true}).fill(folderName);await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.getByRole('dialog')).not.toBeVisible();await expect(page.getByRole('status')).toContainText('Saved.');
 const current=await (await page.request.get('/api/state')).json();const created=current.folders.find((f:any)=>f.name===folderName);if(created)createdFolders.push(created.id);
 expect(errors).toEqual([]);
});
test('direct download through UI and streamed file download',async({page})=>{
 await page.goto('/');await page.getByLabel('Access key',{exact:true}).fill(key);await page.getByRole('button',{name:'Open my space'}).click();await expect(page.getByLabel('Download link')).toBeVisible();
 await page.getByLabel('Download link').fill('https://releases.ubuntu.com/24.04/SHA256SUMS');const addedPromise=page.waitForResponse(r=>r.url().endsWith('/api/transfers')&&r.request().method()==='POST');await page.getByRole('button',{name:'Add download',exact:true}).click();await expect(page.getByRole('heading',{name:'On its way.'})).toBeVisible();
 const added=await (await addedPromise).json();const row=page.getByRole('article').filter({has:page.getByRole('heading',{name:'SHA256SUMS',exact:true})}).first();await expect(row.getByText('Ready',{exact:true})).toBeVisible({timeout:45000});await row.getByRole('button',{name:'Browse SHA256SUMS'}).click();
 await expect(page.getByRole('button',{name:'SHA256SUMS',exact:false}).first()).toBeVisible();const downloadPromise=page.waitForEvent('download');await page.getByRole('link',{name:'Download SHA256SUMS',exact:true}).click();const download=await downloadPromise;expect(download.suggestedFilename()).toBe('SHA256SUMS');expect(await download.failure()).toBeNull();const removed=await page.request.post(`/api/transfers/${added.id}`,{headers:{Origin:'http://localhost:4310'},data:{action:'delete'}});expect(removed.status()).toBe(200);
});
