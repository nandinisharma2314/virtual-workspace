import { renderMail } from './mail-template.js';

describe('transactional mail template', () => {
  it('keeps a six-digit verification code contiguous in HTML and plain text', () => {
    const { html, text } = renderMail({
      category: 'Account security',
      title: 'Your verification code',
      preheader: 'Use your one-time code.',
      paragraphs: ['Use this code to confirm your email address.'],
      primary: {
        label: 'Continue sign-up',
        url: 'https://example.test/get-started?code=012345&intent=signup',
      },
      code: '012345',
      note: 'Keep your code private.',
    });
    expect(html).toContain('>012345</p>');
    expect(html).toContain('code=012345&amp;intent=signup');
    expect(text).toContain('Verification code: 012345');
    expect(text).toContain('code=012345&intent=signup');
  });

  it('escapes invitation text and retains the plain-text action links', () => {
    const { html, text } = renderMail({
      category: 'Channel invitation',
      title: 'You’re invited to #<Studio>',
      preheader: 'A teammate sent an invitation.',
      paragraphs: ['Join <Studio> to collaborate.'],
      details: [{ label: 'Invited by', value: 'Maya & Priya' }],
      primary: {
        label: 'Accept invitation',
        url: 'https://example.test/accept',
      },
      secondary: {
        label: 'Decline invitation',
        url: 'https://example.test/decline',
      },
      note: 'Open this invitation in nannex.',
    });
    expect(html).toContain('#&lt;Studio&gt;');
    expect(html).toContain('Maya &amp; Priya');
    expect(html).not.toContain('<Studio>');
    expect(text).toContain('Accept invitation: https://example.test/accept');
    expect(text).toContain('Decline invitation: https://example.test/decline');
  });
});
