import { describe, expect, it } from 'vitest';
import { matchFolder, normName, parseFolderLink } from './photo-sharepoint.service';

describe('SharePoint photo import', () => {
  it('reads folder links, including the shared view', () => {
    const shared = 'https://groupmotaz-my.sharepoint.com/shared?listurl=x&id=%2Fpersonal%2Fa%5Fb%5Fgroupmotors%5Faz%2FDocuments%2FGROUPMOTORS%20MEDIA%20TOTAL%2FTurbo%2Eaz%20%C3%A7%C9%99kili%C5%9Fl%C9%99ri&share=y';
    expect(parseFolderLink(shared)).toEqual({ host: 'groupmotaz-my.sharepoint.com', site: '/personal/a_b_groupmotors_az', path: 'GROUPMOTORS MEDIA TOTAL/Turbo.az çəkilişləri' });
    expect(parseFolderLink('https://groupmotaz.sharepoint.com/sites/gmip/Shared Documents/Media/Toyota').path).toBe('Media/Toyota');
    expect(() => parseFolderLink('https://example.com/x')).toThrow();
  });
  it('maps folder names to stock models', () => {
    expect(normName('Yeni Mazda CX-5')).toBe('cx5');
    expect(normName('Toyota Camry - Silver - Orta')).toBe('camry');
    const toyota = ['CAMRY', 'COROLLA', 'COROLLA CROSS', 'LC300', 'PRADO', 'RAV4'];
    expect(matchFolder('Toyota LC250', toyota)).toEqual(['PRADO']);
    expect(matchFolder('Toyota LC300 Hybrid - Black - Full', toyota)).toEqual(['LC300']);
    expect(matchFolder('Corolla Cross', toyota)).toEqual(['COROLLA CROSS']);
    expect(matchFolder('Toyota Camry - Silver - Orta', toyota)).toEqual(['CAMRY']);
    const mazda = ['Mazda 3', 'Mazda CX5', 'Mazda CX60', 'Mazda CX-30'];
    expect(matchFolder('Yeni Mazda CX-5', mazda)).toEqual(['Mazda CX5']);
    expect(matchFolder('Köhnə Mazda CX-5', mazda)).toEqual([]);
    expect(matchFolder('Mazda 3', mazda)).toEqual(['Mazda 3']);
    expect(matchFolder('Mazda 3 hatchback', mazda)).toEqual([]);
    const byd = ['Seal 5 DM-İ', 'Seal 6 DM-İ', 'Sealion 6 DM-i', 'Sealion 6 EV', 'Yuan Up EV'];
    expect(matchFolder('BYD Seal 5', byd)).toEqual(['Seal 5 DM-İ']);
    expect(matchFolder('BYD Sealion 6 EV', byd)).toEqual(['Sealion 6 EV']);
    expect(matchFolder('BYD Sealion DM-i', byd)).toEqual(['Sealion 6 DM-i']);
    expect(matchFolder('BYD Yuan UP', byd)).toEqual(['Yuan Up EV']);
    expect(matchFolder('L200', ['NEW L200', 'OUTLANDER', 'Outlander Sport'])).toEqual(['NEW L200']);
    expect(matchFolder('Outlander', ['NEW L200', 'OUTLANDER', 'Outlander Sport'])).toEqual(['OUTLANDER']);
  });
  it('matches short and brand-prefixed folder names', () => {
    const toyota = ['COROLLA', 'COROLLA CROSS', 'YARIS CROSS', 'RAV4'];
    expect(matchFolder('yaris', toyota)).toEqual(['YARIS CROSS']);
    expect(matchFolder('Corolla', toyota)).toEqual(['COROLLA']);
    expect(matchFolder('mazda 3', ['Mazda 3', 'CX-5'])).toEqual(['Mazda 3']);
    expect(matchFolder('Outlander', ['Outlander', 'Outlander Sport'])).toEqual(['Outlander']);
    expect(matchFolder('co', toyota)).toEqual([]);
  });
});
