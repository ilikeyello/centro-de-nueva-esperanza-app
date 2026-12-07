/**
 * Supabase Client Service (Read-Only)
 * This client is for public-facing church sites and only performs read operations.
 * It uses a public organization ID from environment variables to fetch the correct data.
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  getLivestreamFromMainSite,
  getMusicTracksFromMainSite,
  getEventsFromMainSite,
  getAnnouncementsFromMainSite,
  type LivestreamInfo,
  type MusicTrack
} from './lib/mainSiteData';
import { parseRepeatRule, nextOccurrence, type RepeatRule } from './lib/bulletin';

// --- Environment Variables ---
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const churchOrgId = import.meta.env.VITE_CHURCH_ORG_ID;

// --- Validate Environment Variables ---
if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables. Please check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
}
if (!churchOrgId) {
  throw new Error('Missing church organization ID. Please set VITE_CHURCH_ORG_ID.');
}

/**
 * Posts store their photos in `image_urls`. Anything created before galleries
 * existed only has the single `image_url`, so fall back to it and hand callers
 * one shape either way.
 */
function normalizeImageUrls(imageUrls: unknown, imageUrl: unknown): string[] {
  const list = Array.isArray(imageUrls)
    ? imageUrls.filter((url): url is string => typeof url === 'string' && url.length > 0)
    : [];
  if (list.length > 0) return list;
  return typeof imageUrl === 'string' && imageUrl.length > 0 ? [imageUrl] : [];
}

// --- Create a single, public Supabase client ---
export const supabase = createClient(supabaseUrl, supabaseAnonKey);

// --- Types matching the database schema ---
export type Sermon = SermonItem;

export interface SermonItem {
  id: number;
  title: string;
  /** Mux playback id used by <mux-player> in the app. */
  muxPlaybackId: string | null;
  muxStatus?: string | null;
  createdAt: string;
  description?: string;
  /**
   * How the sermon got here: 'livestream' = auto-saved recording of a broadcast,
   * 'upload' = devotional the admin uploaded by hand. Drives the badge in the UI.
   */
  source?: 'upload' | 'livestream' | null;
  /** Date of the service/devotional, which can differ from when the row was created. */
  sermonDate?: string | null;
  /** @deprecated legacy YouTube field, no longer used for playback. */
  youtubeUrl?: string;
}

export type RsvpFieldType = 'text' | 'number' | 'select' | 'boolean' | 'multiselect';

export interface RsvpField {
  key: string;
  label: string;
  type: RsvpFieldType;
  required: boolean;
  options: string[];
}

export interface Event {
  id: number;
  organization_id: string;
  titleEn: string;
  titleEs: string;
  descriptionEn: string | null;
  descriptionEs: string | null;
  eventDate: string;
  location: string;
  maxAttendees: number | null;
  imageUrl: string | null;
  /** Full photo set, in display order. First entry matches `imageUrl`. */
  imageUrls: string[];
  createdAt: string;
  createdBy: string;
  rsvpCount: number;
  rsvpFields: RsvpField[];
  /** Further dates besides `eventDate` (which is always the first date). */
  extraDates: string[];
  /** Weekly repeat, if any. Starts on `eventDate`. */
  repeat: RepeatRule | null;
  pinned: boolean;
}

export interface Announcement {
  id: number;
  organization_id: string;
  titleEn: string;
  titleEs: string;
  contentEn: string;
  contentEs: string;
  priority: string;
  createdAt: string;
  createdBy: string;
  imageUrl: string | null;
  /** Full photo set, in display order. First entry matches `imageUrl`. */
  imageUrls: string[];
  /** Null means it never expires. */
  expiresAt: string | null;
  pinned: boolean;
  /** 'post' is a regular bulletin post (not an announcement). */
  kind: 'announcement' | 'post';
}

export interface PrayerRequest {
  id: number;
  organization_id: string;
  title: string;
  description: string;
  isAnonymous: boolean;
  userId: string;
  userName: string | null;
  prayerCount: number;
  createdAt: string;
}

export interface BulletinComment {
  id: number;
  bulletinPostId: number;
  organization_id: string;
  authorName: string;
  authorId: string | null;
  content: string;
  createdAt: string;
}

export interface BulletinPost {
  id: number;
  organization_id: string;
  title: string;
  content: string;
  authorName: string;
  authorId: string | null;
  likeCount: number;
  createdAt: string;
  comments: BulletinComment[];
}

export interface ChurchInfo {
  id: string;
  organization_id: string;
  name: string;
  address: string;
  phone: string;
  email: string;
  serviceTimes: string;
  description: string | null;
  facebookPageUrl: string | null;
  youtubeUrl: string | null;
  latitude: number | null;
  longitude: number | null;
}


// --- API Service (Read-Only) ---
export class ChurchApiService {
  private client: SupabaseClient = supabase;
  private orgId: string = churchOrgId;

  // Sermons — video assets stored in the `sermons` table and streamed via Mux.
  // Two kinds land here: recordings Mux saves automatically when a livestream
  // ends (source = 'livestream') and devotionals the admin uploads by hand
  // (source = 'upload'). Only assets that have finished processing (status
  // "ready" with a playback id) and are published are returned, so the app never
  // tries to play an unavailable or hidden video.
  async listSermons(): Promise<{ sermons: SermonItem[] }> {
    try {
      const { data, error } = await this.client
        .from('sermons')
        .select('id, title, description, mux_playback_id, mux_status, created_at, source, sermon_date')
        .eq('organization_id', this.orgId)
        .eq('mux_status', 'ready')
        .not('mux_playback_id', 'is', null)
        .not('published', 'is', false)
        .order('sermon_date', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
        .limit(50);

      if (error) throw error;

      const sermons: SermonItem[] = (data || []).map((s: any) => ({
        id: s.id,
        title: s.title,
        muxPlaybackId: s.mux_playback_id,
        muxStatus: s.mux_status,
        createdAt: s.created_at,
        description: s.description,
        source: s.source ?? null,
        sermonDate: s.sermon_date ?? null,
      }));

      return { sermons };
    } catch (e) {
      console.log('Could not load sermons from Supabase:', e);
      return { sermons: [] };
    }
  }
  
  // Events
  async listEvents(params: { upcoming?: boolean }): Promise<{ events: Event[] }> {
    // No date filter in the query: events can repeat or have extra dates, so
    // whether one is still upcoming is worked out below, not by event_date alone.
    const { data, error } = await this.client
      .from('events')
      .select('*, event_rsvps(attendees)')
      .eq('organization_id', this.orgId)
      .order('event_date', { ascending: false });
    
    if (error) throw error;
    
    const events = data.map((e: any) => ({
      id: e.id,
      organization_id: e.organization_id,
      titleEn: e.title_en ?? e.title ?? "",
      titleEs: e.title_es ?? e.title ?? "",
      descriptionEn: e.description_en ?? e.description ?? "",
      descriptionEs: e.description_es ?? e.description ?? "",
      eventDate: e.event_date,
      location: e.location,
      maxAttendees: e.max_attendees,
      imageUrl: e.image_url ?? null,
      imageUrls: normalizeImageUrls(e.image_urls, e.image_url),
      createdAt: e.created_at,
      createdBy: e.created_by,
      rsvpCount: Array.isArray(e.event_rsvps)
        ? e.event_rsvps.reduce((sum: number, r: any) => sum + (r.attendees || 1), 0)
        : 0,
      rsvpFields: Array.isArray(e.rsvp_fields) ? e.rsvp_fields : [],
      extraDates: Array.isArray(e.extra_dates) ? e.extra_dates : [],
      repeat: parseRepeatRule(e.repeat_rule),
      pinned: e.pinned === true
    }));

    if (params.upcoming) {
      // Only events that still have a date ahead of them, soonest first.
      const now = new Date();
      const withNext = events
        .map((ev: Event) => ({ ev, next: nextOccurrence(ev, now) }))
        .filter((x: { ev: Event; next: Date | null }) => x.next !== null)
        .sort((a: { next: Date | null }, b: { next: Date | null }) => a.next!.getTime() - b.next!.getTime());
      return { events: withNext.map((x: { ev: Event }) => x.ev) };
    }

    return { events };
  }
  
  // Announcements
  async listAnnouncements(params: { limit?: number }): Promise<{ announcements: Announcement[] }> {
    const { data, error } = await this.client
      .from('announcements')
      .select('*')
      .eq('organization_id', this.orgId)
      .order('priority', { ascending: true })
      .order('created_at', { ascending: false })
      .limit(params.limit || 50);
    
    if (error) throw error;
    
    const announcements = data.map((a: any) => ({
      id: a.id,
      organization_id: a.organization_id,
      titleEn: a.title_en ?? a.title ?? "",
      titleEs: a.title_es ?? a.title ?? "",
      contentEn: a.content_en ?? a.content ?? "",
      contentEs: a.content_es ?? a.content ?? "",
      priority: a.priority ?? "normal",
      createdAt: a.created_at,
      createdBy: a.created_by ?? "",
      imageUrl: a.image_url ?? null,
      imageUrls: normalizeImageUrls(a.image_urls, a.image_url),
      expiresAt: a.expires_at ?? null,
      pinned: a.pinned === true,
      kind: (a.kind === 'post' ? 'post' : 'announcement') as 'announcement' | 'post'
    }));
    
    return { announcements };
  }
  
  // Prayer Requests
  async listPrayerRequests(): Promise<{ prayers: PrayerRequest[] }> {
    const { data, error } = await this.client
      .from('prayer_requests')
      .select('id, organization_id, title, description, is_anonymous, user_id, user_name, prayer_count, created_at')
      .eq('organization_id', this.orgId)
      .order('created_at', { ascending: false });

    if (error) throw error;

    const prayers = (data ?? []).map((p: any) => ({
      id: p.id,
      organization_id: p.organization_id,
      title: p.title,
      description: p.description,
      isAnonymous: p.is_anonymous,
      userId: p.user_id,
      userName: p.user_name,
      prayerCount: p.prayer_count,
      createdAt: p.created_at,
    }));

    return { prayers };
  }
  
  // Church Info
  async getChurchInfo(): Promise<ChurchInfo | null> {
    const { data, error } = await this.client
      .from('church_info')
      .select('*')
      .eq('organization_id', this.orgId)
      .single();
    
    if (error && error.code !== 'PGRST116') throw error; // PGRST116 is "not found"
    
    if (!data) return null;
    
    return {
      id: data.id,
      organization_id: data.organization_id,
      name: data.name,
      address: data.address,
      phone: data.phone,
      email: data.email,
      serviceTimes: data.service_times,
      description: data.description,
      facebookPageUrl: data.facebook_page_url,
      youtubeUrl: data.youtube_url,
      latitude: data.latitude,
      longitude: data.longitude
    };
  }
  
  // Bulletin Posts
  async listBulletinPosts(): Promise<{ posts: BulletinPost[] }> {
    const { data: postsData, error: postsError } = await this.client
      .from('bulletin_posts')
      .select('*')
      .eq('organization_id', this.orgId)
      .order('created_at', { ascending: false });

    if (postsError) throw postsError;

    const postIds = (postsData ?? []).map((p: any) => p.id).filter((id: any) => typeof id === 'number');

    const { data: commentsData, error: commentsError } = postIds.length
      ? await this.client
          .from('bulletin_comments')
          .select('id, bulletin_post_id, organization_id, author_name, author_id, content, created_at')
          .eq('organization_id', this.orgId)
          .in('bulletin_post_id', postIds)
          .order('created_at', { ascending: true })
      : { data: [], error: null };

    if (commentsError) throw commentsError;

    const commentsByPostId = new Map<number, BulletinComment[]>();
    (commentsData ?? []).forEach((c: any) => {
      const mapped: BulletinComment = {
        id: c.id,
        bulletinPostId: c.bulletin_post_id,
        organization_id: c.organization_id,
        authorName: c.author_name,
        authorId: c.author_id,
        content: c.content,
        createdAt: c.created_at,
      };

      const existing = commentsByPostId.get(mapped.bulletinPostId) ?? [];
      existing.push(mapped);
      commentsByPostId.set(mapped.bulletinPostId, existing);
    });

    const posts = (postsData ?? []).map((p: any) => ({
      id: p.id,
      organization_id: p.organization_id,
      title: p.title,
      content: p.content,
      authorName: p.author_name,
      authorId: p.author_id ?? null,
      likeCount: p.like_count ?? 0,
      createdAt: p.created_at,
      comments: commentsByPostId.get(p.id) ?? [],
    }));

    return { posts };
  }
  
  // --- External Data (from main site) ---
  async getLivestream(): Promise<LivestreamInfo> {
    return getLivestreamFromMainSite();
  }
  
  async listMusicTracks(): Promise<MusicTrack[]> {
    return getMusicTracksFromMainSite();
  }

  // --- Write Operations (User Generated Content) ---
  
  async createBulletinPost(post: { title: string; content: string; authorName: string; authorId?: string | null }): Promise<BulletinPost> {
    const { data, error } = await this.client
      .from('bulletin_posts')
      .insert({
        organization_id: this.orgId,
        title: post.title,
        content: post.content,
        author_name: post.authorName,
        author_id: post.authorId
      })
      .select()
      .single();

    if (error) throw error;

    return {
      id: data.id,
      organization_id: data.organization_id,
      title: data.title,
      content: data.content,
      authorName: data.author_name,
      authorId: data.author_id ?? null,
      likeCount: data.like_count ?? 0,
      createdAt: data.created_at,
      comments: []
    };
  }

  async createBulletinComment(comment: { postId: number; content: string; authorName: string; authorId?: string | null }): Promise<BulletinComment> {
    const { data, error } = await this.client
      .from('bulletin_comments')
      .insert({
        organization_id: this.orgId,
        bulletin_post_id: comment.postId,
        content: comment.content,
        author_name: comment.authorName,
        author_id: comment.authorId
      })
      .select()
      .single();

    if (error) throw error;

    return {
      id: data.id,
      bulletinPostId: data.bulletin_post_id,
      organization_id: data.organization_id,
      authorName: data.author_name,
      authorId: data.author_id,
      content: data.content,
      createdAt: data.created_at
    };
  }

  async createPrayerRequest(prayer: { title: string; description: string; isAnonymous: boolean; authorName?: string | null; userId?: string | null }): Promise<PrayerRequest> {
    const { data, error } = await this.client
      .from('prayer_requests')
      .insert({
        organization_id: this.orgId,
        title: prayer.title,
        description: prayer.description,
        is_anonymous: prayer.isAnonymous,
        user_name: prayer.authorName,
        user_id: prayer.userId
      })
      .select()
      .single();

    if (error) throw error;

    return {
      id: data.id,
      organization_id: data.organization_id,
      title: data.title,
      description: data.description,
      isAnonymous: data.is_anonymous,
      userId: data.user_id,
      userName: data.user_name,
      prayerCount: data.prayer_count,
      createdAt: data.created_at,
    };
  }

  async incrementPrayerCount(prayerId: number): Promise<void> {
    const { data: current, error: fetchError } = await this.client
      .from('prayer_requests')
      .select('prayer_count')
      .eq('id', prayerId)
      .single();

    if (fetchError) throw fetchError;

    const { error: updateError } = await this.client
      .from('prayer_requests')
      .update({ prayer_count: (current?.prayer_count || 0) + 1 })
      .eq('id', prayerId);

    if (updateError) throw updateError;
  }

  async reportContent(report: {
    contentType: 'bulletin_post' | 'bulletin_comment' | 'prayer_request' | 'prayer_comment';
    contentId: number;
    reason?: string | null;
    reporterId?: string | null;
  }): Promise<void> {
    const { error } = await this.client
      .from('content_reports')
      .insert({
        organization_id: this.orgId,
        content_type: report.contentType,
        content_id: report.contentId,
        reason: report.reason ?? null,
        reporter_id: report.reporterId ?? null,
      });

    if (error) throw error;
  }

  async incrementLikeCount(postId: number): Promise<void> {
    const { data: current, error: fetchError } = await this.client
      .from('bulletin_posts')
      .select('like_count')
      .eq('id', postId)
      .single();

    if (fetchError) throw fetchError;

    const { error: updateError } = await this.client
      .from('bulletin_posts')
      .update({ like_count: (current?.like_count || 0) + 1 })
      .eq('id', postId);

    if (updateError) throw updateError;
  }

  async decrementLikeCount(postId: number): Promise<void> {
    const { data: current, error: fetchError } = await this.client
      .from('bulletin_posts')
      .select('like_count')
      .eq('id', postId)
      .single();

    if (fetchError) throw fetchError;

    const { error: updateError } = await this.client
      .from('bulletin_posts')
      .update({ like_count: Math.max(0, (current?.like_count || 0) - 1) })
      .eq('id', postId);

    if (updateError) throw updateError;
  }

  async createAnnouncement(announcement: {
    titleEn: string;
    titleEs: string;
    contentEn: string;
    contentEs: string;
    priority?: string;
  }): Promise<Announcement> {
    // Try bilingual columns first; fall back to simple title/content if they don't exist
    let result = await this.client
      .from('announcements')
      .insert({
        organization_id: this.orgId,
        title_en: announcement.titleEn,
        title_es: announcement.titleEs,
        content_en: announcement.contentEn,
        content_es: announcement.contentEs,
        priority: announcement.priority || 'normal',
        created_by: 'user',
      })
      .select()
      .single();

    if (result.error && result.error.message.includes('column')) {
      result = await this.client
        .from('announcements')
        .insert({
          organization_id: this.orgId,
          title: announcement.titleEn,
          content: announcement.contentEn,
          priority: announcement.priority || 'normal',
          created_by: 'user',
        })
        .select()
        .single();
    }

    if (result.error) throw result.error;
    const data = result.data;

    return {
      id: data.id,
      organization_id: data.organization_id,
      titleEn: data.title_en ?? data.title ?? "",
      titleEs: data.title_es ?? data.title ?? "",
      contentEn: data.content_en ?? data.content ?? "",
      contentEs: data.content_es ?? data.content ?? "",
      priority: data.priority,
      createdAt: data.created_at,
      createdBy: data.created_by ?? "",
      imageUrl: data.image_url ?? null,
      imageUrls: normalizeImageUrls(data.image_urls, data.image_url),
      expiresAt: data.expires_at ?? null,
      pinned: data.pinned === true,
      kind: (data.kind === 'post' ? 'post' : 'announcement') as 'announcement' | 'post',
    };
  }

  async deleteAnnouncement(id: number): Promise<void> {
    const { error } = await this.client
      .from('announcements')
      .delete()
      .eq('id', id)
      .eq('organization_id', this.orgId);

    if (error) throw error;
  }

  async createEvent(event: {
    titleEn: string;
    titleEs: string;
    descriptionEn?: string;
    descriptionEs?: string;
    eventDate: string;
    location: string;
    maxAttendees?: number;
  }): Promise<Event> {
    let result = await this.client
      .from('events')
      .insert({
        organization_id: this.orgId,
        title_en: event.titleEn,
        title_es: event.titleEs,
        description_en: event.descriptionEn || null,
        description_es: event.descriptionEs || null,
        event_date: event.eventDate,
        location: event.location,
        max_attendees: event.maxAttendees || null,
        created_by: 'user',
      })
      .select()
      .single();

    if (result.error && result.error.message.includes('column')) {
      result = await this.client
        .from('events')
        .insert({
          organization_id: this.orgId,
          title: event.titleEn,
          description: event.descriptionEn || null,
          event_date: event.eventDate,
          location: event.location,
          max_attendees: event.maxAttendees || null,
          created_by: 'user',
        })
        .select()
        .single();
    }

    if (result.error) throw result.error;
    const data = result.data;

    return {
      id: data.id,
      organization_id: data.organization_id,
      titleEn: data.title_en ?? data.title ?? "",
      titleEs: data.title_es ?? data.title ?? "",
      descriptionEn: data.description_en ?? data.description ?? "",
      descriptionEs: data.description_es ?? data.description ?? "",
      eventDate: data.event_date,
      location: data.location,
      maxAttendees: data.max_attendees,
      imageUrl: data.image_url ?? null,
      imageUrls: normalizeImageUrls(data.image_urls, data.image_url),
      createdAt: data.created_at,
      createdBy: data.created_by,
      rsvpCount: 0,
      rsvpFields: Array.isArray(data.rsvp_fields) ? data.rsvp_fields : [],
      extraDates: Array.isArray(data.extra_dates) ? data.extra_dates : [],
      repeat: parseRepeatRule(data.repeat_rule),
      pinned: data.pinned === true,
    };
  }

  async createRsvp(rsvp: {
    eventId: number;
    userName?: string | null;
    userEmail?: string;
    attendees?: number;
    userId?: string | null;
    responses?: Record<string, unknown>;
  }): Promise<void> {
    // Identify the participant. Callers may pass a stable id (e.g. a localStorage
    // participant id); otherwise fall back to a per-session id so the same
    // browser session can't duplicate-submit (the DB also enforces uniqueness).
    let userId = rsvp.userId || null;
    if (!userId) {
      userId = sessionStorage.getItem('rsvp_user_id');
      if (!userId) {
        userId = crypto.randomUUID();
        sessionStorage.setItem('rsvp_user_id', userId);
      }
    }

    const { error } = await this.client
      .from('event_rsvps')
      .upsert({
        event_id: rsvp.eventId,
        user_id: userId,
        user_name: rsvp.userName || null,
        user_email: rsvp.userEmail || null,
        attendees: rsvp.attendees && rsvp.attendees > 0 ? rsvp.attendees : 1,
        responses: rsvp.responses && typeof rsvp.responses === 'object' ? rsvp.responses : {},
      }, { onConflict: 'event_id,user_id' });

    if (error) throw error;
  }

  async deleteEvent(id: number): Promise<void> {
    const { error } = await this.client
      .from('events')
      .delete()
      .eq('id', id)
      .eq('organization_id', this.orgId);

    if (error) throw error;
  }

  // --- Property getters for backward compatibility ---
  get events() {
    return {
      list: (params?: { upcoming?: boolean }) => this.listEvents(params || {}),
      create: (event: {
        titleEn: string;
        titleEs: string;
        descriptionEn?: string;
        descriptionEs?: string;
        eventDate: string;
        location: string;
        maxAttendees?: number;
      }) => this.createEvent(event),
      delete: (id: number) => this.deleteEvent(id)
    };
  }

  get prayers() {
    return {
      create: (prayer: { title: string; description: string; isAnonymous: boolean; authorName?: string | null; userId?: string | null }) => 
        this.createPrayerRequest(prayer)
    };
  }

  get announcements() {
    return {
      list: (params?: { limit?: number }) => this.listAnnouncements(params || {}),
      create: (announcement: { titleEn: string; titleEs: string; contentEn: string; contentEs: string; priority?: string; imageUrl?: string | null }) =>
        this.createAnnouncement(announcement),
      delete: (id: number) => this.deleteAnnouncement(id)
    };
  }

  get bulletin() {
    return {
      posts: {
        list: () => this.listBulletinPosts(),
        create: (post: { title: string; content: string; authorName: string; authorId?: string | null }) =>
          this.createBulletinPost(post)
      }
    };
  }

  get church() {
    return {
      info: () => this.getChurchInfo()
    };
  }
}

// --- Create and export a singleton instance ---
export const churchApi = new ChurchApiService();

// --- Re-export main site data functions for direct use ---
export {
  getLivestreamFromMainSite,
  getMusicTracksFromMainSite,
  getEventsFromMainSite,
  getAnnouncementsFromMainSite
} from './lib/mainSiteData';

export type { MusicTrack } from './lib/mainSiteData';
