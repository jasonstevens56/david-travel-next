import {createClient} from '@sanity/client'
import {
  getAllPosts,
  getPostBySlug,
  searchPosts,
  slugify,
  type Post,
  type PostMeta,
} from './posts'

export {slugify}

export type PublishedPost = {
  title: string
  slug: string
  date: string
  excerpt: string
  featuredImage?: string
  categories: string[]
  tags: string[]
  content: string
}

export type PublishedCategory = {
  name: string
  slug: string
  count: number
}

const sanity = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || 'e4d8eg4j',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: process.env.NEXT_PUBLIC_SANITY_API_VERSION || '2024-01-01',
  useCdn: false,
  perspective: 'published',
})

function toPublishedPost(post: PostMeta, content = ''): PublishedPost {
  return {
    title: post.title,
    slug: post.slug,
    date: post.date,
    excerpt: post.excerpt,
    featuredImage: post.featuredImage,
    categories: post.categories || [],
    tags: post.tags || [],
    content,
  }
}

function toPublishedFullPost(post: Post): PublishedPost {
  return {
    title: post.title,
    slug: post.slug,
    date: post.date,
    excerpt: post.excerpt,
    featuredImage: post.featuredImage,
    categories: post.categories || [],
    tags: post.tags || [],
    content: post.content,
  }
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

function portableTextToHtml(body: any) {
  if (!Array.isArray(body)) return ''

  return body
    .map((block) => {
      if (block?._type !== 'block' || !Array.isArray(block.children)) return ''
      const text = block.children.map((child: any) => escapeHtml(String(child?.text || ''))).join('')
      if (!text) return ''

      if (block.style === 'h2') return `<h2>${text}</h2>`
      if (block.style === 'h3') return `<h3>${text}</h3>`
      if (block.style === 'h4') return `<h4>${text}</h4>`
      if (block.style === 'blockquote') return `<blockquote>${text}</blockquote>`
      return `<p>${text}</p>`
    })
    .filter(Boolean)
    .join('\n')
}

function plainText(body: any) {
  if (!Array.isArray(body)) return ''
  return body
    .map((block) => {
      if (block?._type !== 'block' || !Array.isArray(block.children)) return ''
      return block.children.map((child: any) => String(child?.text || '')).join('')
    })
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function makeExcerpt(value: string, length = 220) {
  const text = String(value || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  if (text.length <= length) return text
  return text.slice(0, length).replace(/\s+\S*$/, '') + '...'
}

function localPostFor(slug: string, title: string) {
  const localPosts = getAllPosts()

  return (
    localPosts.find((post) => post.slug === slug) ||
    localPosts.find((post) => post.title.trim().toLowerCase() === title.trim().toLowerCase()) ||
    localPosts.find((post) => post.slug === slugify(title))
  )
}

function normalizeSanityPost(post: any): PublishedPost {
  const slug = String(post?.slug || '')
  const title = String(post?.title || slug.replaceAll('-', ' '))
  const local = localPostFor(slug, title)
  const bodyText = plainText(post?.body)
  const bodyHtml = portableTextToHtml(post?.body)

  return {
    title,
    slug,
    date: String(post?.publishedAt || post?._createdAt || ''),
    excerpt: String(post?.excerpt || local?.excerpt || makeExcerpt(bodyText)),
    featuredImage: String(post?.mainImageUrl || local?.featuredImage || '/logo.svg'),
    categories: local?.categories || [],
    tags: local?.tags || [],
    content: bodyHtml || '',
  }
}

async function fetchSanityPosts(): Promise<PublishedPost[]> {
  const rows = await sanity.fetch(`
    *[_type == "post" && defined(slug.current)]
      | order(coalesce(publishedAt, _createdAt) desc) {
        _createdAt,
        title,
        "slug": slug.current,
        publishedAt,
        excerpt,
        body,
        "mainImageUrl": mainImage.asset->url
      }
  `)

  return Array.isArray(rows)
    ? rows.filter((row) => row?.slug).map(normalizeSanityPost)
    : []
}

function mergeWithLocalPosts(sanityPosts: PublishedPost[]) {
  const localPosts = getAllPosts().map((post) => toPublishedPost(post))
  const seen = new Set(sanityPosts.map((post) => post.slug))

  return [
    ...sanityPosts,
    ...localPosts.filter((post) => !seen.has(post.slug)),
  ].sort((a, b) => String(b.date).localeCompare(String(a.date)))
}

export async function getAllPublishedPosts(): Promise<PublishedPost[]> {
  try {
    const sanityPosts = await fetchSanityPosts()
    if (sanityPosts.length) return mergeWithLocalPosts(sanityPosts)
  } catch (error) {
    console.error('Sanity fetch failed, using local posts:', error)
  }

  return getAllPosts().map((post) => toPublishedPost(post))
}

export async function getPublishedPosts(): Promise<PublishedPost[]> {
  return getAllPublishedPosts()
}

export async function getPublishedPostBySlug(slug: string): Promise<PublishedPost | null> {
  try {
    const row = await sanity.fetch(
      `
        *[_type == "post" && slug.current == $slug][0] {
          _createdAt,
          title,
          "slug": slug.current,
          publishedAt,
          excerpt,
          body,
          "mainImageUrl": mainImage.asset->url
        }
      `,
      {slug},
    )

    if (row?.slug) {
      const sanityPost = normalizeSanityPost(row)
      const local = getPostBySlug(slug)

      return {
        ...sanityPost,
        content: sanityPost.content || local?.content || '',
        featuredImage:
          sanityPost.featuredImage && sanityPost.featuredImage !== '/logo.svg'
            ? sanityPost.featuredImage
            : local?.featuredImage || '/logo.svg',
      }
    }
  } catch (error) {
    console.error(`Sanity post fetch failed for ${slug}, using local post:`, error)
  }

  const local = getPostBySlug(slug)
  return local ? toPublishedFullPost(local) : null
}

export async function getRecentPosts(limit = 6) {
  const posts = await getAllPublishedPosts()
  return posts.slice(0, limit)
}

export async function getPublishedCategories(): Promise<PublishedCategory[]> {
  const posts = await getAllPublishedPosts()
  const counts = new Map<string, {name: string; count: number}>()

  for (const post of posts) {
    for (const category of post.categories || []) {
      const name = String(category || '').trim()
      if (!name) continue
      const key = slugify(name)
      const existing = counts.get(key)
      if (existing) existing.count += 1
      else counts.set(key, {name, count: 1})
    }
  }

  return Array.from(counts.entries())
    .map(([slug, value]) => ({name: value.name, slug, count: value.count}))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export async function getCategories(): Promise<PublishedCategory[]> {
  return getPublishedCategories()
}

export async function getPostsByCategory(category: string) {
  const posts = await getAllPublishedPosts()
  const wanted = slugify(category)
  return posts.filter((post) => post.categories.some((cat) => slugify(cat) === wanted))
}

export async function searchPublishedPosts(query: string) {
  const q = query.trim().toLowerCase()
  if (!q) return []

  try {
    const posts = await getAllPublishedPosts()
    return posts.filter((post) =>
      [post.title, post.excerpt, post.categories.join(' '), post.tags.join(' ')]
        .join(' ')
        .toLowerCase()
        .includes(q),
    )
  } catch {
    return searchPosts(query).map((post) => toPublishedPost(post))
  }
}
