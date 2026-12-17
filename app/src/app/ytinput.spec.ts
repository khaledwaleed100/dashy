import { describe, it, expect } from 'vitest';
import { ytInput } from './ytinput';

describe('ytInput', () => {
  it('empty or blank -> nothing to do', () => { expect(ytInput('')).toBeNull(); expect(ytInput('   ')).toBeNull(); });
  it('plain words are a search, trimmed', () => expect(ytInput('  lofi beats ')).toEqual({ kind: 'search', query: 'lofi beats' }));
  it('full YouTube links are opened', () => {
    expect(ytInput('https://youtu.be/dQw4w9WgXcQ')).toEqual({ kind: 'url', url: 'https://youtu.be/dQw4w9WgXcQ' });
    expect(ytInput('https://www.youtube.com/watch?v=abc')).toEqual({ kind: 'url', url: 'https://www.youtube.com/watch?v=abc' });
  });
  it('links pasted without https get it added', () => {
    expect(ytInput('youtube.com/watch?v=abc')).toEqual({ kind: 'url', url: 'https://youtube.com/watch?v=abc' });
    expect(ytInput('www.youtube.com/watch?v=abc')).toEqual({ kind: 'url', url: 'https://www.youtube.com/watch?v=abc' });
  });
  it('a search that merely mentions youtube is still a search', () => expect(ytInput('youtube tutorial for beginners')).toEqual({ kind: 'search', query: 'youtube tutorial for beginners' }));
  it('non-YouTube links are searched as text, not opened', () => expect(ytInput('https://evil.com/x')?.kind).toBe('search'));
});
