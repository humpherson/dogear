-- Library entries are independent of their saved items. Quick add is private.
alter table public.collections add column is_quick_add boolean not null default false;
create unique index collections_one_quick_add on public.collections(user_id) where is_quick_add;

create function public.add_library_book(book jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare caller uuid:=auth.uid(); catalog_id uuid; target uuid;
begin
 if caller is null then raise exception 'Authentication required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(caller::text||':library',0));
 catalog_id:=public.ensure_catalog_book(book);
 perform pg_advisory_xact_lock(hashtextextended(caller::text||':'||catalog_id::text,0));
 insert into public.user_books(user_id,book_id) values(caller,catalog_id) on conflict(user_id,book_id) do nothing;
 select ub.id into target from public.user_books ub where ub.user_id=caller and ub.book_id=catalog_id;
 return public.library_entry_result('book',target);
end $$;

create function public.add_library_collection(collection_name text, appearance jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare caller uuid:=auth.uid(); target uuid; title text:=btrim(collection_name,E' \t\r\n');
begin
 if caller is null then raise exception 'Authentication required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(caller::text||':library',0));
 if title is null or char_length(title) not between 1 and 120 then raise exception 'Use a collection name between 1 and 120 characters.'; end if;
 if appearance is not null then
   if jsonb_typeof(appearance) is distinct from 'object' then raise exception 'Choose valid collection appearance.'; end if;
   if exists(select 1 from jsonb_each(appearance) e where
     e.key not in ('icon','background_colour','icon_colour','text_colour','border_colour')
     or jsonb_typeof(e.value) is distinct from 'string'
     or (e.key='icon' and (e.value #>> '{}') not in ('layers','music','tv','book','speech','paw-print','user','face-grinning','star','brush','face-slightly-frowning'))
     or (e.key<>'icon' and (e.value #>> '{}') !~ '^#[0-9a-fA-F]{6}$')
   ) then raise exception 'Choose valid collection appearance.'; end if;
 end if;
 select c.id into target from public.collections c where c.user_id=caller and lower(c.name)=lower(title);
 if target is null then
   insert into public.collections(user_id,name) values(caller,title) returning id into target;
   return public.edit_collection(target,title,appearance);
 end if;
 -- A repeated add reuses the entry without overwriting its saved appearance.
 return public.library_entry_result('collection',target);
end $$;

create function public.save_quick_item(item jsonb)
returns table(quote_record jsonb,library_entry jsonb)
language plpgsql security definer set search_path='' as $$
declare caller uuid:=auth.uid(); target uuid; entry jsonb;
begin
 if caller is null then raise exception 'Authentication required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(caller::text||':library',0));
 -- Validate before creating a destination, including definitions/provenance.
 perform public.saved_item_payload(item);
 select c.id into target from public.collections c where c.user_id=caller and c.is_quick_add;
 if target is null then
   entry:=public.add_library_collection('Unsorted');
   target:=(entry->>'id')::uuid;
   update public.collections c set is_quick_add=true where c.id=target and c.user_id=caller;
 end if;
 return query select * from public.save_collection_quote(item,target);
end $$;

create function public.delete_library_entry(entry_kind text, entry_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare caller uuid:=auth.uid(); catalog_id uuid; target uuid; total bigint;
begin
 if caller is null then raise exception 'Authentication required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(caller::text||':library',0));
 if entry_kind is null or entry_kind not in ('book','collection') then raise exception 'Invalid entry kind.'; end if;
 if entry_kind='book' then
   select ub.id,ub.book_id into target,catalog_id from public.user_books ub where ub.id=entry_id and ub.user_id=caller;
   if target is null then raise exception 'Book not found' using errcode='P0002'; end if;
   perform pg_advisory_xact_lock(hashtextextended(caller::text||':'||catalog_id::text,0));
   select count(*) into total from public.quotes q where q.user_book_id=target and q.user_id=caller;
   delete from public.user_books ub where ub.id=target and ub.user_id=caller;
 else
   select c.id into target from public.collections c where c.id=entry_id and c.user_id=caller;
   if target is null then raise exception 'Collection not found' using errcode='P0002'; end if;
   select count(*) into total from public.quotes q where q.collection_id=target and q.user_id=caller;
   delete from public.collections c where c.id=target and c.user_id=caller;
 end if;
 return jsonb_build_object('entry_kind',entry_kind,'entry_id',target,'deleted_count',total);
end $$;

revoke all on function public.add_library_book(jsonb),public.add_library_collection(text,jsonb),public.save_quick_item(jsonb),public.delete_library_entry(text,uuid) from public,anon,authenticated;
grant execute on function public.add_library_book(jsonb),public.add_library_collection(text,jsonb),public.save_quick_item(jsonb),public.delete_library_entry(text,uuid) to authenticated;

-- Shared, non-public catalogue validation/upsert. Never updates existing metadata.
create function public.ensure_catalog_book(book jsonb) returns uuid
language plpgsql set search_path='' as $$
declare catalog_id uuid; author_list text[];
begin
 if jsonb_typeof(book) is distinct from 'object' then raise exception 'Invalid book'; end if;
 if book->>'source' is null or book->>'source' not in ('open_library','google_books') then raise exception 'Unsupported book source'; end if;
 if book->>'source' = 'open_library' and (book->>'source_id' is null or book->>'source_id' !~ '^OL[0-9]+W$') then raise exception 'Invalid Open Library work identifier'; end if;
 if jsonb_typeof(book->'authors') is distinct from 'array' or jsonb_array_length(book->'authors') > 30 then raise exception 'Invalid authors'; end if;
 if exists(select 1 from jsonb_array_elements(book->'authors') a where jsonb_typeof(a) <> 'string' or char_length(a #>> '{}') > 300) then raise exception 'Invalid author'; end if;
 select coalesce(array_agg(btrim(value)), '{}') into author_list from jsonb_array_elements_text(book->'authors');
 if char_length(book->>'description') > 20000 then raise exception 'Description too long'; end if;
 -- Validate every submission, including metadata for an already-known source ID.
 if book->>'source_id' is null or book->>'source_id' !~ '^[A-Za-z0-9_-]{1,128}$'
 or book->>'title' is null or char_length(btrim(book->>'title')) not between 1 and 1000
 or (book->>'cover_url' is not null and (char_length(book->>'cover_url') > 2048 or book->>'cover_url' !~ '^https://[A-Za-z0-9.-]+(:443)?(/[^[:space:]]*)?$'))
 or (book->>'published_date' is not null and book->>'published_date' !~ '^\d{4}(-\d{2})?(-\d{2})?$')
 or (book->>'isbn_10' is not null and book->>'isbn_10' !~ '^[0-9Xx]{10}$')
 or (book->>'isbn_13' is not null and book->>'isbn_13' !~ '^[0-9]{13}$') then raise exception 'Invalid book metadata'; end if;
 insert into public.books(source,source_id,title,authors,description,published_date,cover_url,isbn_10,isbn_13)
 values (book->>'source',book->>'source_id',btrim(book->>'title'),author_list,regexp_replace(book->>'description','<[^>]*>','','g'),book->>'published_date',book->>'cover_url',book->>'isbn_10',book->>'isbn_13')
 on conflict(source,source_id) do nothing;
 select b.id into catalog_id from public.books b where b.source=book->>'source' and b.source_id=book->>'source_id';
 return catalog_id;
end $$;
revoke all on function public.ensure_catalog_book(jsonb) from public,anon,authenticated;

create or replace function public.save_quote_with_book(book jsonb, quote jsonb)
returns table(quote_id uuid, user_book_id uuid)
language plpgsql security definer set search_path = '' as $$
declare caller uuid := auth.uid(); catalog_id uuid; library_id uuid; saved_id uuid; author_list text[]; quote_text text; payload jsonb;
begin
 if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(caller::text || ':library',0));
 payload := public.saved_item_payload(quote);
 quote_text := payload->>'text';
 catalog_id := public.ensure_catalog_book(book);
 perform pg_advisory_xact_lock(hashtextextended(caller::text || ':' || catalog_id::text,0));
 insert into public.user_books(user_id,book_id) values(caller,catalog_id) on conflict(user_id,book_id) do nothing;
 select ub.id into library_id from public.user_books ub where ub.user_id=caller and ub.book_id=catalog_id;
 insert into public.quotes(user_id,user_book_id,text,page_number,note,item_type,term,lookup_attribution,credit_mode,credit_source)
 values(caller,library_id,quote_text,payload->>'page_number',payload->>'note',payload->>'item_type',payload->>'term',nullif(payload->'lookup_attribution','null'::jsonb),case when payload->>'item_type'='definition' then 'custom' else 'book' end,case when payload->>'item_type'='definition' then payload->>'credit_source' else null end) returning id into saved_id;
 return query select saved_id,library_id;
end $$;

create or replace function public.delete_quote(quote_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare caller uuid := auth.uid(); catalog_id uuid; library_id uuid;
begin
 if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(caller::text || ':library',0));
 select ub.book_id, ub.id into catalog_id,library_id from public.quotes q join public.user_books ub on ub.id=q.user_book_id where q.id=quote_id and q.user_id=caller;
 if library_id is null then raise exception 'Quote not found' using errcode = 'P0002'; end if;
 perform pg_advisory_xact_lock(hashtextextended(caller::text || ':' || catalog_id::text,0));
 delete from public.quotes q where q.id=quote_id and q.user_id=caller;
end $$;

create or replace function public.delete_library_quote(quote_id uuid)
returns table(user_book_id uuid, collection_id uuid, remaining_count bigint)
language plpgsql security definer set search_path='' as $$
declare caller uuid:=auth.uid(); original public.quotes; remaining bigint;
begin
 if caller is null then raise exception 'Authentication required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(caller::text||':library',0));
 select * into original from public.quotes q where q.id=quote_id and q.user_id=caller;
 if original.id is null then raise exception 'Quote not found' using errcode='P0002'; end if;
 if original.user_book_id is not null then
   perform public.delete_quote(quote_id);
   select count(*) into remaining from public.quotes q where q.user_book_id=original.user_book_id and q.user_id=caller;
 else
   delete from public.quotes q where q.id=quote_id and q.user_id=caller;
   select count(*) into remaining from public.quotes q where q.collection_id=original.collection_id and q.user_id=caller;
 end if;
 return query select original.user_book_id,original.collection_id,remaining;
end $$;

create or replace function public.move_quote(quote_id uuid,target_kind text,target_id uuid default null,new_collection_name text default null,credits jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare caller uuid:=auth.uid(); original public.quotes; changed public.quotes; old_kind text; old_id uuid; destination uuid; old_author text; old_source text; old_year text; title text; remaining bigint;
begin
 if caller is null then raise exception 'Authentication required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(caller::text||':library',0));
 select * into original from public.quotes q where q.id=quote_id and q.user_id=caller;
 if original.id is null then raise exception 'Quote not found' using errcode='P0002'; end if;
 old_kind:=case when original.collection_id is null then 'book' else 'collection' end;
 old_id:=coalesce(original.collection_id,original.user_book_id);
 if target_kind is null or target_kind not in ('book','collection') then raise exception 'Invalid destination.'; end if;
 if target_kind='collection' and target_id is null and new_collection_name is not null then
   title:=btrim(new_collection_name,E' \t\r\n');
   if char_length(title) not between 1 and 120 then raise exception 'Use a collection name between 1 and 120 characters.'; end if;
   if exists(select 1 from public.collections c where c.user_id=caller and lower(c.name)=lower(title)) then raise exception 'A collection with this name already exists.'; end if;
   insert into public.collections(user_id,name) values(caller,title) returning id into destination;
 elsif target_id is not null and new_collection_name is null then
   if target_kind='book' then select ub.id into destination from public.user_books ub where ub.id=target_id and ub.user_id=caller;
   else select c.id into destination from public.collections c where c.id=target_id and c.user_id=caller; end if;
 else raise exception 'Choose a destination.';
 end if;
 if destination is null then raise exception 'Destination not found' using errcode='P0002'; end if;
 if target_kind=old_kind and destination=old_id then raise exception 'Choose a different destination.'; end if;
 if original.item_type='definition' then old_author:=null; old_source:=original.credit_source; old_year:=null;
 elsif original.credit_mode='book' then
   select coalesce(nullif(array_to_string(b.authors,', '),''),'Unknown author'),b.title,left(b.published_date,4) into old_author,old_source,old_year
   from public.user_books ub join public.books b on b.id=ub.book_id where ub.id=original.user_book_id and ub.user_id=caller;
 else old_author:=original.credit_author; old_source:=original.credit_source; old_year:=original.credit_year; end if;
 if credits is not null then
   perform public.collection_quote_payload(jsonb_build_object('text',original.text)||credits);
   if (nullif(btrim(credits->>'credit_source'),'')) is distinct from old_source then old_year:=null; end if;
   old_author:=case when original.item_type='definition' then null else nullif(btrim(credits->>'credit_author'),'') end; old_source:=nullif(btrim(credits->>'credit_source'),'');
 end if;
 update public.quotes q set user_book_id=case when target_kind='book' then destination else null end,
 collection_id=case when target_kind='collection' then destination else null end,
 credit_mode='custom',credit_author=old_author,credit_source=old_source,credit_year=old_year
 where q.id=quote_id and q.user_id=caller returning * into changed;
 if old_kind='book' then
   select count(*) into remaining from public.quotes q where q.user_book_id=old_id and q.user_id=caller;
 else
   select count(*) into remaining from public.quotes q where q.collection_id=old_id and q.user_id=caller;
 end if;
 return jsonb_build_object('quote_record',to_jsonb(changed),'source_kind',old_kind,'source_id',old_id,'source_remaining_count',remaining,'source_entry',public.library_entry_result(old_kind,old_id),'destination_entry',public.library_entry_result(target_kind,destination));
end $$;
