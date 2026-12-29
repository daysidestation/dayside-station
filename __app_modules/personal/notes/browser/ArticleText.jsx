import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/** An article as it will read in Notes. Its links are only marked: following one here would leave the share. */
export const ArticleText = ({ body }) => <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml
  components={{ a: ({ children }) => <span className="article-clip__link">{children}</span> }}>{body}</ReactMarkdown>;
