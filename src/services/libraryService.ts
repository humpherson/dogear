import { db } from '../lib/supabase';
import type {
  LibraryBook,
  LibraryEntry,
  CollectionEntry,
  Quote,
  BookSearchResult,
  CollectionDraft,
  FullLibraryEntry,
  EntryKind,
} from '../types';
export async function addLibraryBook(
  book: BookSearchResult,
): Promise<FullLibraryEntry> {
  const { data, error } = await db().rpc('add_library_book', { book });
  if (error) throw error;
  if (!data) throw new Error('The book could not be added.');
  return data as unknown as FullLibraryEntry;
}
export async function addLibraryCollection(
  collection: CollectionDraft,
): Promise<FullLibraryEntry> {
  const { name, ...appearance } = collection;
  const { data, error } = await db().rpc('add_library_collection', {
    collection_name: name,
    appearance,
  });
  if (error) throw error;
  if (!data) throw new Error('The collection could not be added.');
  return data as unknown as FullLibraryEntry;
}
export async function deleteLibraryEntry(kind: EntryKind, id: string) {
  const { data, error } = await db().rpc('delete_library_entry', {
    entry_kind: kind,
    entry_id: id,
  });
  if (error) throw error;
  if (!data) throw new Error('The entry could not be deleted.');
  return data;
}
export async function getLibrary(
  signal?: AbortSignal,
): Promise<LibraryEntry[]> {
  const request = db().rpc('get_library_entries');
  const { data, error } = await (signal
    ? request.abortSignal(signal)
    : request);
  if (error) throw error;
  return data as unknown as LibraryEntry[];
}
export async function getCollection(
  id: string,
  signal?: AbortSignal,
): Promise<CollectionEntry | null> {
  const request = db().rpc('get_library_entry', {
    entry_kind: 'collection',
    entry_id: id,
  });
  const { data, error } = await (signal
    ? request.abortSignal(signal)
    : request);
  if (error) throw error;
  return data as unknown as CollectionEntry | null;
}
export async function getBook(
  id: string,
  signal?: AbortSignal,
): Promise<LibraryBook | null> {
  const request = db().rpc('get_library_entry', {
    entry_kind: 'book',
    entry_id: id,
  });
  const { data, error } = await (signal
    ? request.abortSignal(signal)
    : request);
  if (error) throw error;
  return data as unknown as LibraryBook | null;
}
export async function getQuotes(
  id: string,
  signal?: AbortSignal,
  kind: 'book' | 'collection' = 'book',
): Promise<Quote[]> {
  const request = db()
    .from('quotes')
    .select('*')
    .eq(kind === 'collection' ? 'collection_id' : 'user_book_id', id)
    .order('created_at', { ascending: false });
  const { data, error } = await (signal
    ? request.abortSignal(signal)
    : request);
  if (error) throw error;
  return data as unknown as Quote[];
}
export async function getLibraryItem(
  id: string,
  userId: string,
  signal?: AbortSignal,
): Promise<Quote | null> {
  const request = db()
    .from('quotes')
    .select('*')
    .eq('id', id)
    .eq('user_id', userId);
  const { data, error } = await (
    signal ? request.abortSignal(signal) : request
  ).maybeSingle();
  if (error) throw error;
  return data as unknown as Quote | null;
}
export async function getProfile(id: string) {
  const { data, error } = await db()
    .from('profiles')
    .select('*')
    .eq('id', id)
    .single();
  if (error) throw error;
  return data;
}
export async function updateProfile(id: string, name: string) {
  const { error } = await db()
    .from('profiles')
    .update({ display_name: name.trim() || null })
    .eq('id', id);
  if (error) throw error;
}
