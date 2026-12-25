import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

import { COMPANY_IMAGE_MAX_BYTES, companyImageType, companyImageUrl } from '../lib/companyImages.ts';

/** A company's profile: what an image may be, where it is kept, and who gets to see what. */

let mongod;
let store;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  const url = new URL(mongod.getUri());
  url.pathname = '/company_profile_test';
  await mongoose.connect(url.toString());
  store = await import('../lib/companyProfileStore.ts');
  const { default: CompanyImage } = await import('../models/companyImage.ts');
  await CompanyImage.init();
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

const collection = (name) => mongoose.connection.db.collection(name);
const PNG = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from('png-body')]);
const JPEG = Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.from('jpeg-body')]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
const WEBP = Buffer.concat([Buffer.from('RIFF0000WEBP'), Buffer.from('x')]);
const png = (bytes = PNG) => ({ contentType: 'image/png', bytes });
const userId = String(new mongoose.Types.ObjectId());
const save = (companyId, change = {}) => store.saveCompanyProfile(companyId, userId, { name: 'Acme', website: null, description: 'We build robots.', ...change });

test('only a real PNG or JPEG is an image, and its name and declared type must agree', () => {
  assert.equal(companyImageType(PNG, 'image/png', 'logo.png'), 'image/png');
  assert.equal(companyImageType(JPEG, 'image/jpeg', 'logo.JPG'), 'image/jpeg');
  assert.equal(companyImageType(JPEG, 'image/jpeg', 'logo.jpeg'), 'image/jpeg');
  for (const [bytes, type, name, why] of [
    [SVG, 'image/svg+xml', 'logo.svg', 'an SVG'],
    [SVG, 'image/png', 'logo.png', 'an SVG named as a PNG'],
    [WEBP, 'image/webp', 'logo.webp', 'a WebP'],
    [PNG, 'image/jpeg', 'logo.jpg', 'a PNG named as a JPEG'],
    [PNG, 'image/png', 'logo.jpg', 'a name that disagrees'],
    [PNG, 'image/svg+xml', 'logo.png', 'a type that disagrees'],
    [PNG, 'image/png', 'logo', 'no extension'],
    [Buffer.alloc(0), 'image/png', 'logo.png', 'an empty file'],
  ]) assert.equal(companyImageType(bytes, type, name), null, why);
  assert.ok(COMPANY_IMAGE_MAX_BYTES <= 1024 * 1024);
});

test('only an image this platform stored is a usable address', () => {
  const good = `/api/company/images/${'a'.repeat(24)}?v=1700000000000`;
  assert.equal(companyImageUrl(good), good);
  // An old upload path has a user id in it, and anything else was not stored here.
  for (const bad of [null, undefined, '', '/uploads/company-logos/abc_1.png', 'https://evil.test/a.png', 'javascript:alert(1)', `${good}#x`]) {
    assert.equal(companyImageUrl(bad), null, String(bad));
  }
});

test('a saved profile reads back with its images, and replacing one keeps a single copy', async () => {
  const saved = await save('COMP_A', { logo: png(), banner: { contentType: 'image/jpeg', bytes: JPEG } });
  assert.deepEqual(Object.keys(saved).sort(), ['bannerUrl', 'description', 'logoUrl', 'name', 'pendingName', 'website']);
  assert.ok(companyImageUrl(saved.logoUrl) && companyImageUrl(saved.bannerUrl));
  assert.deepEqual(await store.loadCompanyProfile('COMP_A'), saved);

  const id = saved.logoUrl.match(/images\/([a-f0-9]{24})/)[1];
  const image = await store.loadCompanyImage(id);
  assert.equal(image.contentType, 'image/png');
  assert.deepEqual(Buffer.from(image.bytes), PNG);

  await new Promise((resolve) => setTimeout(resolve, 5));
  const replaced = await save('COMP_A', { logo: png(Buffer.concat([PNG, Buffer.from('2')])) });
  assert.notEqual(replaced.logoUrl, saved.logoUrl, 'a new picture needs a new address, or browsers keep the old one');
  assert.equal(replaced.bannerUrl, saved.bannerUrl, 'a picture that was not sent stays');
  assert.equal(await collection('companyimages').countDocuments({ companyId: 'COMP_A' }), 2);
});

test('removing a picture deletes it and leaves the default', async () => {
  await save('COMP_B', { logo: png(), banner: png() });
  const saved = await save('COMP_B', { removeLogo: true });
  assert.equal(saved.logoUrl, null);
  assert.ok(saved.bannerUrl);
  assert.equal(await collection('companyimages').countDocuments({ companyId: 'COMP_B', kind: 'logo' }), 0);
});

test('one company saving its profile never touches another', async () => {
  const before = await store.loadCompanyProfile('COMP_A');
  await save('COMP_C', { name: 'Other', logo: png(), removeBanner: true });
  assert.deepEqual(await store.loadCompanyProfile('COMP_A'), before);
});

test('students get a name and a safe logo for each company, and nothing else', async () => {
  await collection('companies').insertOne({ companyId: 'COMP_OLD', name: 'Old', logoUrl: `/uploads/company-logos/${userId}_1.png`, website: 'https://old.test', createdBy: new mongoose.Types.ObjectId() });
  const brands = await store.companyBrands(['COMP_A', 'COMP_OLD', undefined, null, 'COMP_NONE']);
  assert.deepEqual([...brands.keys()].sort(), ['COMP_A', 'COMP_OLD']);
  assert.deepEqual(brands.get('COMP_OLD'), { companyName: 'Old', companyLogoUrl: null });
  assert.deepEqual(Object.keys(brands.get('COMP_A')).sort(), ['companyLogoUrl', 'companyName']);
  assert.equal((await store.companyBrands([])).size, 0);
  assert.equal(JSON.stringify([...brands.values()]).includes(userId), false);
});

test('an image id that is unknown or malformed finds nothing', async () => {
  assert.equal(await store.loadCompanyImage('not-an-id'), null);
  assert.equal(await store.loadCompanyImage(String(new mongoose.Types.ObjectId())), null);
});

test('a challenge without a company, or with one that is gone, has no brand', async () => {
  const { brandOf } = await import('../lib/companyProfileStore.ts');
  const brands = new Map([['COMP_1', { companyName: 'Acme', companyLogoUrl: null }]]);
  assert.deepEqual(brandOf(brands, 'COMP_1'), { companyName: 'Acme', companyLogoUrl: null });
  for (const id of [undefined, null, 'COMP_2']) assert.deepEqual(brandOf(brands, id), { companyName: null, companyLogoUrl: null });
});

test('a company\'s own list of challenges is read through an index', async () => {
  const { default: Problem } = await import('../models/problem.ts');
  assert.ok(Problem.schema.indexes().some(([fields]) => JSON.stringify(fields) === '{"companyId":1,"createdAt":-1}'));
});
