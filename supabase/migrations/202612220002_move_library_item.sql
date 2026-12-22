-- Edit and organise an existing item in one owned transaction. Legacy move
-- endpoints remain available to previously deployed clients.
create function public.move_library_item(item_id uuid, target jsonb, item jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare caller uuid:=auth.uid(); original public.quotes; destination uuid;
  result jsonb; changed jsonb; appearance jsonb; kind text;
begin
  if caller is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(caller::text||':library',0));
  select * into original from public.quotes q where q.id=item_id and q.user_id=caller;
  if original.id is null then raise exception 'Item not found' using errcode='P0002'; end if;
  if item is not null then perform public.saved_item_payload(item,to_jsonb(original)); end if;
  if jsonb_typeof(target) is distinct from 'object' or char_length(target::text)>100000
    or target->>'kind' is null or target->>'kind' not in ('book','collection') then
    raise exception 'Choose a destination.';
  end if;
  kind:=target->>'kind';
  if target ? 'id' then
    if exists(select 1 from jsonb_object_keys(target) k where k not in ('kind','id'))
      or jsonb_typeof(target->'id') is distinct from 'string' then raise exception 'Invalid destination.'; end if;
    destination:=(target->>'id')::uuid;
    result:=public.move_quote(item_id,kind,destination);
  elsif kind='book' then
    if exists(select 1 from jsonb_object_keys(target) k where k not in ('kind','book'))
      or jsonb_typeof(target->'book') is distinct from 'object' then raise exception 'Choose a book.'; end if;
    -- This creation is rolled back if moving or editing subsequently fails.
    changed:=public.add_library_book(target->'book');
    destination:=(changed->>'id')::uuid;
    result:=public.move_quote(item_id,'book',destination);
  else
    if jsonb_typeof(target->'name') is distinct from 'string' then raise exception 'Enter a collection name.'; end if;
    appearance:=target-'kind'-'name';
    result:=public.move_quote_with_appearance(item_id,'collection',null,target->>'name',null,appearance);
  end if;
  -- Move first to snapshot original book credits, then edit. Both calls retain
  -- the library lock, and any validation failure rolls back the entire RPC.
  if item is not null then
    changed:=public.edit_library_quote(item_id,item);
    result:=jsonb_set(result,'{quote_record}',changed);
  end if;
  return result;
end $$;
revoke all on function public.move_library_item(uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.move_library_item(uuid,jsonb,jsonb) to authenticated;
notify pgrst, 'reload schema';
