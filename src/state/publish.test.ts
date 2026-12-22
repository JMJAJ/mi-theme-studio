import { describe, expect, it } from 'vitest';

describe('publish flow helpers', () => {
  it('suggests only station tags found in the theme details', async () => {
    const { suggestTags } = await import('./publish');
    const groups = [
      { name: 'Content style', subTags: ['Cool', 'Dark', 'Retro'] },
      { name: 'Design genre', subTags: ['Anime', 'Art', 'Ukiyo-e'] },
    ];
    const info = {
      title: 'Vagabond',
      designer: '',
      author: '',
      version: '1.0',
      description: 'Miyamoto Musashi in ukiyo-e style, dark and cool',
      keywords: 'Anime, samurai',
      artworkFiles: 0,
      artworkBytes: 0,
      artwork: [],
      attributions: [],
    };
    expect(suggestTags(groups, info)).toEqual(['Cool', 'Dark', 'Anime', 'Ukiyo-e']);
    expect(suggestTags(groups, null)).toEqual([]);
  });

  it('lists what the store details still need', async () => {
    const { detailProblems } = await import('./publish');
    const form = { productName: 'Vagabond', versionName: '1.0', designerName: 'Jx', authorName: 'Jx', description: 'Musashi', talkToUs: '', changeLog: '' };
    expect(detailProblems({ form, tags: ['Cool'] })).toEqual([]);
    expect(detailProblems({ form: { ...form, productName: 'x'.repeat(19) }, tags: [] })).toEqual(['a theme name of up to 18 characters', 'at least one tag']);
  });

  it('words review states and update rules like the station', async () => {
    const { reviewState, canUpdate } = await import('./publish');
    expect(reviewState({ auditState: 'WAIT_SNAPSHOT' }).label).toBe('Making screenshots');
    expect(reviewState({ auditState: 'REJECTED' }).tone).toBe('red');
    expect(reviewState({ productStatus: 'ONLINE' }).label).toBe('Live');
    expect(canUpdate({ auditState: 'WAIT_AUDIT' })).toBe(false);
    expect(canUpdate({ auditState: 'REJECTED' })).toBe(true);
    expect(canUpdate({ productStatus: 'ONLINE' })).toBe(true);
  });

  it('reads rejection reasons in any shape', async () => {
    const { refusalReasons } = await import('./publish');
    expect(refusalReasons(null)).toEqual([]);
    expect(refusalReasons({ copyright: ' No proof. ', other: '' })).toEqual(['No proof.']);
    expect(refusalReasons([['a'], { b: 'c' }])).toEqual(['a', 'c']);
  });

  it('asks for a new version number and change log on updates', async () => {
    const { detailProblems } = await import('./publish');
    const form = { productName: 'Vagabond', versionName: '1.0', designerName: 'Jx', authorName: 'Jx', description: 'x', talkToUs: '', changeLog: '' };
    const updateOf = { productId: 'p', productName: 'Vagabond', versionName: '1.0', live: true, refusal: [] };
    expect(detailProblems({ form, tags: ['Cool'], updateOf })).toEqual(['a version newer than 1.0', 'what changed in this version']);
    expect(detailProblems({ form: { ...form, versionName: '1.1', changeLog: 'New icons' }, tags: ['Cool'], updateOf })).toEqual([]);
    // Rejected before it ever went live: resubmitted as it is, like the station's update form.
    expect(detailProblems({ form, tags: ['Cool'], updateOf: { ...updateOf, live: false } })).toEqual([]);
  });

  it('rebuilds the proof when its declaration changes', async () => {
    const { usePublish, proofKey } = await import('./publish');
    usePublish.setState({ aiText: '', workingFiles: 'included', sources: '', process: '' });
    const base = proofKey();
    usePublish.setState({ aiText: 'Wallpaper: Midjourney v6 from my prompt' });
    const withAi = proofKey();
    expect(withAi).not.toBe(base);
    usePublish.setState({ workingFiles: 'missing' });
    expect(proofKey()).not.toBe(withAi);
    usePublish.setState({ process: 'Drew the icon tiles in Figma, exported the layered files.' });
    expect(proofKey()).not.toBe(withAi);
  });

  it('leaves the theme images out once there is a working file', async () => {
    const { artworkIncluded } = await import('./publish');
    const psd = { path: '/a/Lock.psd', rel: 'Lock.psd', size: 1, root: '/a/Lock.psd', source: true, layers: 53 };
    const photo = { ...psd, path: '/a/me.jpg', rel: 'me.jpg', source: false, layers: null };
    const s = { includeArtwork: null, extraEntries: [photo], excludedExtra: [] };
    expect(artworkIncluded(s)).toBe(true);
    expect(artworkIncluded({ ...s, extraEntries: [photo, psd] })).toBe(false);
    expect(artworkIncluded({ ...s, extraEntries: [psd], excludedExtra: [psd.path] })).toBe(true);
    expect(artworkIncluded({ ...s, extraEntries: [psd], includeArtwork: true })).toBe(true);
  });

  it('spots working files a reviewer cannot check', async () => {
    const { sourceProblems } = await import('./publish');
    const file = (rel: string, layers: number | null, source = true) => ({ path: `/a/${rel}`, rel, size: 1, root: `/a/${rel}`, source, layers });
    expect(sourceProblems([])).toEqual({ flat: [], noPsd: false });
    expect(sourceProblems([file('a.xcf', 9), file('b.fig', null)])).toEqual({ flat: [], noPsd: true });
    expect(sourceProblems([file('a.xcf', 9), file('a.psd', 9)])).toEqual({ flat: [], noPsd: false });
    expect(sourceProblems([file('a.PSD', 1), file('b.jpg', null, false)])).toEqual({ flat: ['a.PSD'], noPsd: false });
  });
});
