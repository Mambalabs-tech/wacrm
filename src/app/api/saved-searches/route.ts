import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { createSavedSearch, listSavedSearches, NurturingError } from '@/lib/nurturing/service';

function bad(message: string, status = 400) { return NextResponse.json({ error: message }, { status }); }

export async function GET(request: Request) {
  try {
    const { accountId } = await getCurrentAccount();
    const url = new URL(request.url);
    const rows = await listSavedSearches(accountId, url.searchParams.get('contact_id') ?? undefined);
    return NextResponse.json({ savedSearches: rows });
  } catch (err) {
    if (err instanceof NurturingError) return bad(err.message, err.status);
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  let ctx; try { ctx = await requireRole('agent'); } catch (err) { return toErrorResponse(err); }
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return bad('Invalid JSON body.');
  const contactId = typeof body.contact_id === 'string' ? body.contact_id : '';
  if (!contactId) return bad('contact_id is required.');
  try {
    const savedSearch = await createSavedSearch({
      accountId: ctx.accountId,
      contactId,
      name: typeof body.name === 'string' ? body.name : undefined,
      location: typeof body.location === 'string' ? body.location : undefined,
      listingType: body.listing_type === 'rent' || body.listing_type === 'sale' ? body.listing_type : undefined,
      propertyType: typeof body.property_type === 'string' ? body.property_type : undefined,
      minPrice: typeof body.min_price === 'number' ? body.min_price : undefined,
      maxPrice: typeof body.max_price === 'number' ? body.max_price : undefined,
      bedrooms: typeof body.bedrooms === 'number' ? body.bedrooms : undefined,
      bathrooms: typeof body.bathrooms === 'number' ? body.bathrooms : undefined,
      amenities: Array.isArray(body.amenities) ? body.amenities.filter((x): x is string => typeof x === 'string') : undefined,
      marketingConsent: body.marketing_consent === true,
      createdBy: ctx.userId,
    });
    return NextResponse.json({ savedSearch }, { status: 201 });
  } catch (err) {
    if (err instanceof NurturingError) return bad(err.message, err.status);
    return bad('Failed to create saved search.', 500);
  }
}
