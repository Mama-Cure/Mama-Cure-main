import { useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import AppointmentManagement, { type AppointmentPrefill } from '@/components/AppointmentManagement';
import {
  ArrowLeft,
  CalendarDays,
  ChevronRight,
  LoaderCircle,
  MapPin,
  Navigation,
  Phone,
  Search,
  Star,
  Stethoscope,
  X,
} from 'lucide-react';
import LogoBadge from '@/components/LogoBadge';
import { callGeminiJson } from '@/services/nutritionApi';

const doctorCategories = [
  'All Maternity & Care',
  'OB/GYN (Postpartum)',
  'Pediatrician (Newborn)',
  'Lactation Consultant',
  'Postpartum Mental Health',
  '24/7 Maternity Emergency',
] as const;

type DoctorCategory = (typeof doctorCategories)[number];

type SpecialistTriage = {
  category: DoctorCategory;
  reason: string;
  isUrgent: boolean;
};

const postpartumTriageInstructions = `You are a cautious, compassionate care-navigation assistant for postpartum parents and newborns. This is informational guidance, not a diagnosis or a substitute for professional care.

Choose exactly one category from the provided response schema. Use All Maternity & Care when the symptoms do not clearly point to one specialty. If the symptoms include a potentially serious postpartum or newborn warning sign, set isUrgent to true and choose 24/7 Maternity Emergency. Warning signs include heavy bleeding, severe headache or vision changes, high fever, chest pain, trouble breathing, or a baby having trouble breathing. Also treat an immediate risk of harm to the parent or baby as urgent.

Write reason as one or two warm, clear sentences explaining the recommendation. If urgent, clearly say to seek emergency care now. Do not diagnose, prescribe, or minimize symptoms. Return only the JSON object.`;

const postpartumTriageSchema = {
  type: 'OBJECT',
  properties: {
    category: { type: 'STRING', enum: [...doctorCategories] },
    reason: { type: 'STRING' },
    isUrgent: { type: 'BOOLEAN' },
  },
  required: ['category', 'reason', 'isUrgent'],
};

type Coordinates = {
  latitude: number;
  longitude: number;
};

type ClinicResult = {
  id: string;
  name: string;
  category: string;
  distanceKm: number;
  address: string;
  phone: string | null;
  tags: Record<string, string>;
};

type OverpassElement = {
  id: number;
  type: string;
  tags: Record<string, string>;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
};

type NominatimResult = {
  place_id?: number | string;
  osm_id?: number;
  osm_type?: string;
  lat: string;
  lon: string;
  name?: string;
  class?: string;
  type?: string;
  display_name?: string;
  extratags?: Record<string, string>;
};

function isDoctorCategory(value: unknown): value is DoctorCategory {
  return doctorCategories.some((category) => category === value);
}

async function getSpecialistTriage(symptoms: string, signal: AbortSignal): Promise<SpecialistTriage> {
  if (!import.meta.env.VITE_GEMINI_API_KEY?.trim()) {
    throw new Error('The Gemini API key is missing. Add VITE_GEMINI_API_KEY to your local environment and restart the app.');
  }

  const result = await callGeminiJson(
    [{ text: `${postpartumTriageInstructions}\n\nPostpartum or newborn symptoms:\n${symptoms}` }],
    postpartumTriageSchema,
    signal,
  );
  if (!result) throw new Error('Gemini could not recommend a specialist right now. Please try again.');
  if (!isDoctorCategory(result.category) || typeof result.reason !== 'string' || typeof result.isUrgent !== 'boolean') {
    throw new Error('Gemini returned an incomplete care suggestion. Please try again.');
  }

  const reason = result.reason.trim();
  if (!reason) throw new Error('Gemini returned an empty care suggestion. Please try again.');

  return {
    category: result.isUrgent ? '24/7 Maternity Emergency' : result.category,
    reason,
    isUrgent: result.isUrgent,
  };
}

const specialtyKeywords: Record<Exclude<DoctorCategory, 'All Maternity & Care'>, string[]> = {
  'OB/GYN (Postpartum)': ['ob/gyn', 'obstetric', 'gynec', 'gynaec', 'maternity', 'midwi', 'women'],
  'Pediatrician (Newborn)': ['pediatric', 'paediatric', 'newborn', 'infant', 'child'],
  'Lactation Consultant': ['lactat', 'breastfeed', 'breast feed', 'lactation'],
  'Postpartum Mental Health': ['mental health', 'psychiatr', 'psycholog', 'counsell', 'counsel', 'therap', 'postnatal depression'],
  '24/7 Maternity Emergency': ['emergency', '24/7', '24 hour', 'maternity emergency'],
};

const OVERPASS_ENDPOINT = 'https://overpass-api.de/api/interpreter';
const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const OPEN_METEO_GEOCODING_ENDPOINT = 'https://geocoding-api.open-meteo.com/v1/search';
const OVERPASS_MIRRORS = [
  OVERPASS_ENDPOINT,
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
const SEARCH_RADIUS_METERS = 8000;
let lastNominatimRequestAt = 0;
const geocodedLocationCache: Record<string, { lat: number; lon: number }> = {};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isNominatimResult(value: unknown): value is NominatimResult {
  return isRecord(value)
    && typeof value.lat === 'string'
    && typeof value.lon === 'string'
    && (value.place_id === undefined || typeof value.place_id === 'number' || typeof value.place_id === 'string')
    && (value.osm_id === undefined || typeof value.osm_id === 'number')
    && (value.osm_type === undefined || typeof value.osm_type === 'string')
    && (value.name === undefined || typeof value.name === 'string')
    && (value.class === undefined || typeof value.class === 'string')
    && (value.type === undefined || typeof value.type === 'string')
    && (value.display_name === undefined || typeof value.display_name === 'string')
    && (value.extratags === undefined || isStringRecord(value.extratags));
}

function isValidCoordinates(latitude: number, longitude: number) {
  return Number.isFinite(latitude)
    && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90
    && Math.abs(longitude) <= 180;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((item) => typeof item === 'string');
}

function isOverpassElement(value: unknown): value is OverpassElement {
  if (!isRecord(value) || typeof value.id !== 'number' || typeof value.type !== 'string' || !isStringRecord(value.tags)) {
    return false;
  }
  if ((value.lat !== undefined && typeof value.lat !== 'number')
    || (value.lon !== undefined && typeof value.lon !== 'number')) {
    return false;
  }
  return value.center === undefined
    || (isRecord(value.center) && typeof value.center.lat === 'number' && typeof value.center.lon === 'number');
}

function haversineDistanceKm(first: Coordinates, second: Coordinates) {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const latitudeDifference = radians(second.latitude - first.latitude);
  const longitudeDifference = radians(second.longitude - first.longitude);
  const rawValue = Math.sin(latitudeDifference / 2) ** 2
    + Math.cos(radians(first.latitude))
    * Math.cos(radians(second.latitude))
    * Math.sin(longitudeDifference / 2) ** 2;
  const value = Math.min(1, Math.max(0, rawValue));
  return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

function getFacilityCategory(tags: Record<string, string>) {
  if (tags.amenity === 'hospital' || tags.healthcare === 'hospital') return 'Hospital';
  if (tags.amenity === 'clinic' || tags.healthcare === 'clinic') return 'Clinic';
  if (tags.amenity === 'doctors' || tags.healthcare === 'doctor') return 'Doctors';
  return 'Healthcare facility';
}

function hasSpecialtyMatch(tags: Record<string, string>, category: Exclude<DoctorCategory, 'All Maternity & Care'>) {
  const specialtyDetails = [
    tags['healthcare:speciality'],
    tags['healthcare:specialty'],
    tags.speciality,
    tags.specialty,
    tags.emergency === 'yes' ? 'emergency' : '',
  ].filter(Boolean).join(' ').toLocaleLowerCase();
  const searchableDetails = [
    specialtyDetails,
    tags.name,
    tags['name:en'],
    tags.healthcare,
  ].filter(Boolean).join(' ').toLocaleLowerCase();
  return specialtyKeywords[category].some((keyword) => searchableDetails.includes(keyword));
}

function getClinicAddress(tags: Record<string, string>, fallback: string) {
  if (tags['addr:full']) return tags['addr:full'];
  const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
  const locality = tags['addr:suburb'] || tags['addr:neighbourhood'];
  const city = tags['addr:city'] || tags['addr:town'] || tags['addr:village'];
  const address = [
    street,
    tags['addr:unit'] ? `Unit ${tags['addr:unit']}` : '',
    locality,
    city,
    tags['addr:postcode'],
    tags['addr:state'],
  ].filter(Boolean);
  return address.length > 0 ? address.join(', ') : fallback;
}

function getNearbyClinics(
  elements: OverpassElement[],
  origin: Coordinates,
  locationLabel: string,
): ClinicResult[] {
  const allClinics = elements.flatMap((element) => {
    const latitude = element.center?.lat ?? element.lat;
    const longitude = element.center?.lon ?? element.lon;
    if (latitude === undefined || longitude === undefined) return [];

    const tags = element.tags;
    return [{
      id: `${element.type}-${element.id}`,
      name: tags.name
        || tags['name:en']
        || tags.operator
        || tags['addr:full']?.split(',')[0].trim()
        || 'Healthcare facility',
      category: getFacilityCategory(tags),
      distanceKm: haversineDistanceKm(origin, { latitude, longitude }),
      address: getClinicAddress(tags, locationLabel),
      phone: tags['contact:phone']?.trim() || tags.phone?.trim() || null,
      tags,
    }];
  });
  return Array.from(new Map(allClinics.map((clinic) => [clinic.id, clinic])).values())
    .sort((first, second) => first.distanceKm - second.distanceKm);
}

function mergeFacilityResults(...facilityLists: ClinicResult[][]) {
  const uniqueFacilities = new Map<string, ClinicResult>();
  for (const facility of facilityLists.flat()) {
    const normalizedName = facility.name.trim().toLocaleLowerCase();
    const dedupeKey = normalizedName && normalizedName !== 'healthcare facility'
      ? `name:${normalizedName}`
      : facility.id;
    if (!uniqueFacilities.has(dedupeKey)) uniqueFacilities.set(dedupeKey, facility);
  }
  return Array.from(uniqueFacilities.values())
    .sort((first, second) => first.distanceKm - second.distanceKm);
}

function ClinicResultCard({
  clinic,
  onSave,
}: {
  clinic: ClinicResult;
  onSave: () => void;
}) {
  const destination = encodeURIComponent(`${clinic.name}, ${clinic.address}`);
  const reviewsQuery = encodeURIComponent(`${clinic.name} ${clinic.address} reviews`);

  return (
    <li className="rounded-3xl border border-[#e9ded5] bg-white/85 p-5 text-left shadow-sm backdrop-blur sm:p-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0">
          <h3 className="font-display text-lg font-medium tracking-tight text-[#4a4540] sm:text-xl">
            {clinic.name}
          </h3>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-[#f7e8e0] px-3 py-1 text-xs font-medium text-[#9c514c]">
              {clinic.category}
            </span>
            <span className="text-xs font-medium text-[#6b655d]">
              {clinic.distanceKm < 0.1
                ? 'Less than 0.1 km away'
                : `${clinic.distanceKm.toFixed(1)} km away`}
            </span>
          </div>
        </div>
        <p className="flex items-start gap-2 text-sm font-light leading-relaxed text-[#6b655d] sm:max-w-xs">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#c97b76]" />
          {clinic.address}
        </p>
      </div>

      <div className="mt-5 flex flex-wrap gap-2 border-t border-[#eee4dc] pt-4">
        {clinic.phone ? (
          <a
            href={`tel:${clinic.phone}`}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#d8ccc2] bg-white/80 px-4 py-2 text-xs font-medium text-[#4a4540] transition-colors hover:border-[#c97b76] hover:text-[#c97b76] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76]"
          >
            <Phone className="h-3.5 w-3.5" />
            Call
          </a>
        ) : (
          <button
            type="button"
            disabled
            className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-full border border-[#e9ded5] bg-[#f7f2ee] px-4 py-2 text-xs font-medium text-[#a59c92]"
          >
            <Phone className="h-3.5 w-3.5" />
            Number not available
          </button>
        )}
        <a
          href={`https://www.google.com/maps/dir/?api=1&destination=${destination}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-full border border-[#d8ccc2] bg-white/80 px-4 py-2 text-xs font-medium text-[#4a4540] transition-colors hover:border-[#c97b76] hover:text-[#c97b76] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76]"
        >
          <Navigation className="h-3.5 w-3.5" />
          Directions
        </a>
        <a
          href={`https://www.google.com/search?q=${reviewsQuery}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-full border border-[#d8ccc2] bg-white/80 px-4 py-2 text-xs font-medium text-[#4a4540] transition-colors hover:border-[#c97b76] hover:text-[#c97b76] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76]"
        >
          <Star className="h-3.5 w-3.5" />
          Reviews
        </a>
        <button
          type="button"
          onClick={onSave}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#c97b76] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#b96d68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76] focus-visible:ring-offset-2"
        >
          <CalendarDays className="h-3.5 w-3.5" />
          Save to Appointments
        </button>
      </div>
    </li>
  );
}

function createOverpassQuery(origin: Coordinates) {
  const coordinatePair = `${origin.latitude},${origin.longitude}`;
  return `[out:json][timeout:10];(node["amenity"~"hospital|clinic|doctors"](around:${SEARCH_RADIUS_METERS},${coordinatePair});way["amenity"~"hospital|clinic|doctors"](around:${SEARCH_RADIUS_METERS},${coordinatePair}););out center 100;`;
}

async function fetchOverpassFacilities(query: string, signal: AbortSignal) {
  let lastError = 'No Overpass servers responded.';

  for (const endpoint of OVERPASS_MIRRORS) {
    if (signal.aborted) throw new DOMException('Search was cancelled.', 'AbortError');

    const attemptController = new AbortController();
    const forwardAbort = () => attemptController.abort();
    signal.addEventListener('abort', forwardAbort, { once: true });
    const timeoutId = window.setTimeout(() => attemptController.abort(), 8000);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: attemptController.signal,
      });
      if (!response.ok) {
        lastError = `${endpoint} returned ${response.status}.`;
        continue;
      }

      const payload: unknown = await response.json();
      if (!isRecord(payload) || !Array.isArray(payload.elements)) {
        lastError = `${endpoint} returned an invalid response.`;
        continue;
      }
      return payload.elements.filter(isOverpassElement);
    } catch (error) {
      if (signal.aborted) throw error;
      lastError = attemptController.signal.aborted
        ? `${endpoint} timed out after 8 seconds.`
        : error instanceof Error
          ? error.message
          : `${endpoint} failed.`;
    } finally {
      window.clearTimeout(timeoutId);
      signal.removeEventListener('abort', forwardAbort);
    }
  }

  throw new Error(lastError);
}

async function waitForNominatimRateLimit(signal: AbortSignal) {
  const waitMs = Math.max(0, 1000 - (Date.now() - lastNominatimRequestAt));
  if (waitMs > 0) await new Promise((resolve) => window.setTimeout(resolve, waitMs));
  if (signal.aborted) throw new DOMException('Search was cancelled.', 'AbortError');
  lastNominatimRequestAt = Date.now();
}

async function fetchJsonWithTimeout(
  url: URL,
  signal: AbortSignal,
  timeoutMs: number,
  init: RequestInit = {},
): Promise<unknown> {
  if (signal.aborted) throw new DOMException('Search was cancelled.', 'AbortError');
  const controller = new AbortController();
  const forwardAbort = () => controller.abort();
  signal.addEventListener('abort', forwardAbort, { once: true });
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) throw new Error(`Location service returned ${response.status}.`);
    return await response.json();
  } catch (error) {
    if (signal.aborted) throw error;
    if (controller.signal.aborted) throw new Error(`Location service timed out after ${timeoutMs / 1000} seconds.`);
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
    signal.removeEventListener('abort', forwardAbort);
  }
}

async function geocodeCity(query: string, signal: AbortSignal): Promise<Coordinates> {
  const cacheKey = query.trim().toLocaleLowerCase();
  if (Object.prototype.hasOwnProperty.call(geocodedLocationCache, cacheKey)) {
    const cached = geocodedLocationCache[cacheKey];
    return { latitude: cached.lat, longitude: cached.lon };
  }

  let nominatimError = 'Nominatim did not find this location.';
  try {
    await waitForNominatimRateLimit(signal);
    const url = new URL(NOMINATIM_ENDPOINT);
    url.searchParams.set('format', 'json');
    url.searchParams.set('q', query);
    url.searchParams.set('limit', '1');
    const payload = await fetchJsonWithTimeout(url, signal, 8000, {
      headers: { 'Accept-Language': 'en' },
    });
    if (!Array.isArray(payload) || payload.length === 0 || !isNominatimResult(payload[0])) {
      throw new Error('Nominatim could not find this location.');
    }

    const latitude = Number(payload[0].lat);
    const longitude = Number(payload[0].lon);
    if (!isValidCoordinates(latitude, longitude)) {
      throw new Error('Nominatim returned invalid coordinates.');
    }
    geocodedLocationCache[cacheKey] = { lat: latitude, lon: longitude };
    return { latitude, longitude };
  } catch (error) {
    if (signal.aborted) throw error;
    nominatimError = error instanceof Error ? error.message : nominatimError;
  }

  try {
    const url = new URL(OPEN_METEO_GEOCODING_ENDPOINT);
    url.searchParams.set('name', query);
    url.searchParams.set('count', '1');
    const payload = await fetchJsonWithTimeout(url, signal, 8000);
    const results = isRecord(payload) && Array.isArray(payload.results) ? payload.results : [];
    const firstResult: unknown = results[0];
    if (
      !isRecord(firstResult)
      || typeof firstResult.latitude !== 'number'
      || typeof firstResult.longitude !== 'number'
      || !isValidCoordinates(firstResult.latitude, firstResult.longitude)
    ) {
      throw new Error('Open-Meteo could not find this location.');
    }

    geocodedLocationCache[cacheKey] = {
      lat: firstResult.latitude,
      lon: firstResult.longitude,
    };
    return {
      latitude: firstResult.latitude,
      longitude: firstResult.longitude,
    };
  } catch (error) {
    if (signal.aborted) throw error;
    const openMeteoError = error instanceof Error ? error.message : 'Open-Meteo geocoding failed.';
    throw new Error(`Location lookup failed in Nominatim (${nominatimError}) and Open-Meteo (${openMeteoError}).`);
  }
}

async function fetchNominatimFacilities(
  origin: Coordinates,
  fallbackLocation: string,
  signal: AbortSignal,
) {
  await waitForNominatimRateLimit(signal);
  const viewbox = [
    Math.max(-180, origin.longitude - 0.075),
    Math.min(90, origin.latitude + 0.075),
    Math.min(180, origin.longitude + 0.075),
    Math.max(-90, origin.latitude - 0.075),
  ].join(',');
  const createSearchUrl = (query: string) => {
    const url = new URL(NOMINATIM_ENDPOINT);
    url.searchParams.set('format', 'json');
    url.searchParams.set('limit', '40');
    url.searchParams.set('bounded', '1');
    url.searchParams.set('viewbox', viewbox);
    url.searchParams.set('q', query);
    url.searchParams.set('extratags', '1');
    return url;
  };
  const [hospitalSearch, clinicSearch] = await Promise.allSettled([
    fetchJsonWithTimeout(createSearchUrl('hospital'), signal, 12_000, {
      headers: { 'Accept-Language': 'en' },
    }),
    fetchJsonWithTimeout(createSearchUrl('clinic'), signal, 12_000, {
      headers: { 'Accept-Language': 'en' },
    }),
  ]);
  if (signal.aborted) throw new DOMException('Search was cancelled.', 'AbortError');

  const successfulSearches = [hospitalSearch, clinicSearch]
    .filter((search): search is PromiseFulfilledResult<unknown> => search.status === 'fulfilled')
    .map((search) => search.value)
    .filter(Array.isArray);
  if (successfulSearches.length === 0) {
    const failures = [hospitalSearch, clinicSearch]
      .filter((search): search is PromiseRejectedResult => search.status === 'rejected')
      .map((search) => search.reason instanceof Error ? search.reason.message : 'Nominatim search failed.');
    throw new Error(failures.join(' '));
  }

  const uniqueResults = new Map<string, NominatimResult>();
  let fallbackIndex = 0;
  for (const result of successfulSearches.flat().filter(isNominatimResult)) {
    const name = result.name || result.display_name?.split(',')[0].trim();
    const dedupeKey = result.place_id !== undefined
      ? `place:${result.place_id}`
      : name
        ? `name:${name.toLocaleLowerCase()}`
        : result.osm_id !== undefined
          ? `osm:${result.osm_type ?? ''}:${result.osm_id}`
          : `result:${fallbackIndex++}`;
    if (!uniqueResults.has(dedupeKey)) uniqueResults.set(dedupeKey, result);
  }

  const elements = Array.from(uniqueResults.values()).flatMap((result, index) => {
    const latitude = Number(result.lat);
    const longitude = Number(result.lon);
    if (!isValidCoordinates(latitude, longitude)) return [];

    const tags = { ...(result.extratags ?? {}) };
    if (result.name) tags.name = result.name;
    if (result.display_name) tags['addr:full'] = result.display_name;
    if (result.class === 'amenity' && result.type) tags.amenity = result.type;
    if (result.class === 'healthcare' && result.type) tags.healthcare = result.type;
    if (result.place_id !== undefined) tags['nominatim:place_id'] = String(result.place_id);

    return [{
      id: result.osm_id ?? index + 1,
      type: result.osm_type ?? 'nominatim',
      tags,
      center: { lat: latitude, lon: longitude },
    }];
  });

  return getNearbyClinics(elements, origin, fallbackLocation);
}

async function reverseGeocodeLocation(origin: Coordinates, signal: AbortSignal) {
  await waitForNominatimRateLimit(signal);
  const url = new URL('https://nominatim.openstreetmap.org/reverse');
  url.searchParams.set('format', 'json');
  url.searchParams.set('lat', String(origin.latitude));
  url.searchParams.set('lon', String(origin.longitude));

  const controller = new AbortController();
  const forwardAbort = () => controller.abort();
  signal.addEventListener('abort', forwardAbort, { once: true });
  const timeoutId = window.setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(url, {
      headers: { 'Accept-Language': 'en' },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Reverse geocoding returned ${response.status}.`);
    }

    const payload: unknown = await response.json();
    if (!isRecord(payload)) throw new Error('Reverse geocoding returned an invalid response.');

    const address = isRecord(payload.address) ? payload.address : {};
    const neighborhood = address.suburb || address.neighbourhood || address.city_district;
    const city = address.city || address.town || address.village || address.municipality || address.county;
    const area = [neighborhood, city]
      .filter((part): part is string => typeof part === 'string' && part.length > 0)
      .filter((part, index, parts) => parts.indexOf(part) === index)
      .join(', ');
    if (area) return area;

    return typeof payload.display_name === 'string'
      ? payload.display_name.split(',').slice(0, 2).join(', ').trim()
      : '';
  } finally {
    window.clearTimeout(timeoutId);
    signal.removeEventListener('abort', forwardAbort);
  }
}

export default function AppointmentHub() {
  const navigate = useNavigate();
  const [view, setView] = useState<'hub' | 'doctors' | 'appointments'>('hub');
  const [doctorStep, setDoctorStep] = useState<'selection' | 'results'>('selection');
  const [appointmentPrefill, setAppointmentPrefill] = useState<AppointmentPrefill>();
  const [selectedCategory, setSelectedCategory] = useState<DoctorCategory>('All Maternity & Care');
  const [locationSearch, setLocationSearch] = useState('');
  const [symptoms, setSymptoms] = useState('');
  const [triageNote, setTriageNote] = useState<SpecialistTriage | null>(null);
  const [triageError, setTriageError] = useState('');
  const [isFindingSpecialist, setIsFindingSpecialist] = useState(false);
  const [allFacilities, setAllFacilities] = useState<ClinicResult[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [isLoadingClinics, setIsLoadingClinics] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [locationLabel, setLocationLabel] = useState('your current location');
  const searchRequestId = useRef(0);
  const activeSearchController = useRef<AbortController | null>(null);
  const triageController = useRef<AbortController | null>(null);

  const beginSearch = () => {
    activeSearchController.current?.abort();
    const controller = new AbortController();
    activeSearchController.current = controller;
    const requestId = ++searchRequestId.current;
    setAllFacilities([]);
    setShowAll(false);
    setSearchError('');
    setIsLoadingClinics(true);
    return { requestId, controller };
  };

  const loadNearbyClinics = async (
    origin: Coordinates,
    fallbackLocation: string,
    requestId: number,
    controller: AbortController,
  ) => {
    const searchNearby = async () => {
      let overpassFacilities: ClinicResult[] = [];
      let overpassError: unknown;
      try {
        const elements = await fetchOverpassFacilities(
          createOverpassQuery(origin),
          controller.signal,
        );
        overpassFacilities = getNearbyClinics(elements, origin, fallbackLocation)
          .filter((clinic) => clinic.distanceKm <= SEARCH_RADIUS_METERS / 1000);
        if (overpassFacilities.length >= 3) return overpassFacilities;
      } catch (error) {
        overpassError = error;
        if (requestId !== searchRequestId.current) throw overpassError;
      }

      try {
        const nominatimFacilities = await fetchNominatimFacilities(
          origin,
          fallbackLocation,
          controller.signal,
        );
        return mergeFacilityResults(overpassFacilities, nominatimFacilities);
      } catch (nominatimError) {
        if (requestId !== searchRequestId.current) throw nominatimError;
        throw new Error(
          `Nearby clinic search failed: ${
            nominatimError instanceof Error
              ? nominatimError.message
              : overpassError instanceof Error
                ? overpassError.message
                : 'Please try again.'
          }`,
        );
      }
    };

    try {
      const results = await searchNearby();
      if (requestId !== searchRequestId.current) return;
      setAllFacilities(results);
    } catch (error) {
      if (requestId !== searchRequestId.current) return;
      setSearchError(
        error instanceof Error
          ? `Unable to load nearby clinics: ${error.message}`
          : 'Unable to load nearby clinics. Please try again.',
      );
    } finally {
      if (requestId === searchRequestId.current) {
        setIsLoadingClinics(false);
        activeSearchController.current = null;
      }
    }
  };

  const requestCurrentLocation = () => {
    const { requestId, controller } = beginSearch();
    const fallbackLocation = 'Near your current location';
    setLocationLabel(fallbackLocation);

    if (!navigator.geolocation) {
      setSearchError('Location access is not available in this browser. Search for a city or PIN code instead.');
      setIsLoadingClinics(false);
      return;
    }

    try {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          if (requestId !== searchRequestId.current) return;
          setLocationSearch('');
          const origin = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          };
          void (async () => {
            let resolvedLabel = 'your current location (area name unavailable)';
            try {
              const area = await reverseGeocodeLocation(origin, controller.signal);
              if (area) resolvedLabel = area;
            } catch {
              if (requestId !== searchRequestId.current) return;
            }
            if (requestId !== searchRequestId.current) return;
            setLocationLabel(resolvedLabel);
            await loadNearbyClinics(origin, resolvedLabel, requestId, controller);
          })();
        },
        (error) => {
          if (requestId !== searchRequestId.current) return;
          setIsLoadingClinics(false);
          activeSearchController.current = null;
          setSearchError(
            error.code === error.PERMISSION_DENIED
              ? 'Location permission was denied. Allow location access or search for a city or PIN code.'
              : 'Could not determine your location. Try again or search for a city or PIN code.',
          );
        },
        { enableHighAccuracy: false, maximumAge: 60_000, timeout: 10_000 },
      );
    } catch (error) {
      if (requestId !== searchRequestId.current) return;
      setIsLoadingClinics(false);
      activeSearchController.current = null;
      setSearchError(
        error instanceof Error
          ? `Could not access your location: ${error.message}`
          : 'Could not access your location. Search for a city or PIN code instead.',
      );
    }
  };

  const handleLocationSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = locationSearch.trim();
    if (!query) {
      setSearchError('Enter a city, neighborhood, or PIN code to search.');
      return;
    }

    const { requestId, controller } = beginSearch();
    setLocationLabel(query);
    try {
      const origin = await geocodeCity(query, controller.signal);
      if (requestId !== searchRequestId.current) return;
      await loadNearbyClinics(origin, query, requestId, controller);
    } catch (error) {
      if (requestId !== searchRequestId.current) return;
      setIsLoadingClinics(false);
      activeSearchController.current = null;
      setSearchError(
        error instanceof Error
          ? error.message
          : 'Unable to search this location. Please try again.',
      );
    }
  };

  if (view === 'appointments') {
    return (
      <AppointmentManagement
        initialValues={appointmentPrefill}
        onBack={() => {
          setAppointmentPrefill(undefined);
          setView('hub');
        }}
      />
    );
  }

  const cancelTriageRequest = () => {
    const controller = triageController.current;
    triageController.current = null;
    controller?.abort();
    setIsFindingSpecialist(false);
  };

  const handleSpecialistSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTriageError('');
    if (!symptoms.trim()) {
      cancelTriageRequest();
      setTriageNote(null);
      setSelectedCategory('All Maternity & Care');
      setShowAll(false);
      setDoctorStep('results');
      requestCurrentLocation();
      return;
    }

    setTriageNote(null);
    cancelTriageRequest();
    const controller = new AbortController();
    triageController.current = controller;
    setIsFindingSpecialist(true);
    let didTimeout = false;
    const timeoutId = window.setTimeout(() => {
      didTimeout = true;
      controller.abort();
    }, 20_000);

    try {
      const triage = await getSpecialistTriage(symptoms.trim(), controller.signal);
      if (controller.signal.aborted || triageController.current !== controller) return;
      setTriageNote(triage);
      setSelectedCategory(triage.category);
      setShowAll(false);
      setDoctorStep('results');
      requestCurrentLocation();
    } catch (error) {
      if (triageController.current !== controller) return;
      setTriageError(
        didTimeout
          ? 'The care suggestion took too long to load. Please try again.'
          : error instanceof Error
            ? error.message
            : 'Could not get a specialist suggestion. Please try again.',
      );
    } finally {
      window.clearTimeout(timeoutId);
      if (triageController.current === controller) {
        triageController.current = null;
        setIsFindingSpecialist(false);
      }
    }
  };

  const selectCategory = (category: DoctorCategory) => {
    cancelTriageRequest();
    setTriageError('');
    setTriageNote(null);
    setSelectedCategory(category);
    setShowAll(false);
    setDoctorStep('results');
    requestCurrentLocation();
  };

  const cancelNearbySearch = () => {
    cancelTriageRequest();
    activeSearchController.current?.abort();
    activeSearchController.current = null;
    searchRequestId.current += 1;
    setIsLoadingClinics(false);
  };

  const openDoctorSearch = () => {
    cancelNearbySearch();
    setSelectedCategory('All Maternity & Care');
    setLocationSearch('');
    setSymptoms('');
    setTriageNote(null);
    setTriageError('');
    setAllFacilities([]);
    setShowAll(false);
    setSearchError('');
    setDoctorStep('selection');
    setView('doctors');
  };

  const returnToAppointmentOptions = () => {
    cancelNearbySearch();
    setView('hub');
  };

  const saveClinicToAppointments = (clinic: ClinicResult) => {
    setAppointmentPrefill({ doctorName: clinic.name, location: clinic.address });
    setView('appointments');
  };

  const specialtyFacilities = selectedCategory === 'All Maternity & Care'
    ? allFacilities
    : allFacilities.filter((facility) => hasSpecialtyMatch(facility.tags, selectedCategory));
  const automaticSpecialtyFallback =
    selectedCategory !== 'All Maternity & Care'
    && allFacilities.length > 0
    && specialtyFacilities.length === 0;
  const isShowingAllFacilities =
    showAll
    || selectedCategory === 'All Maternity & Care'
    || automaticSpecialtyFallback;
  const visibleFacilities = isShowingAllFacilities
    ? allFacilities.map((facility) => ({
      ...facility,
      category: selectedCategory === 'All Maternity & Care'
        ? facility.category
        : `${facility.category} · General & Maternity Care`,
    }))
    : specialtyFacilities.map((facility) => ({
      ...facility,
      category: selectedCategory,
    }));
  const canToggleShowAll =
    selectedCategory !== 'All Maternity & Care'
    && allFacilities.length > 0;

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-hidden bg-[#fbf5f0]">
      <div className="pointer-events-none absolute -left-24 top-10 h-72 w-72 rounded-full bg-[#f3d4cb] opacity-50 blur-3xl pp-float" />
      <div className="pointer-events-none absolute -right-20 bottom-20 h-80 w-80 rounded-full bg-[#cdd9c5] opacity-40 blur-3xl pp-float-slow" />

      <header className="relative z-10 flex items-center justify-between px-6 py-6 sm:px-12">
        <LogoBadge className="h-12" />
        <button
          type="button"
          onClick={() => navigate('/dashboard')}
          className="inline-flex items-center gap-2 rounded-full border border-[#d8ccc2] bg-white/80 px-4 py-2.5 text-sm font-medium text-[#4a4540] backdrop-blur transition-colors hover:border-[#c97b76] hover:text-[#c97b76] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76]"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.7} />
          Back to dashboard
        </button>
      </header>

      <main className="relative z-10 w-full flex-1 px-6 pb-16 pt-8 sm:px-12 sm:pt-12">
        <div className="mx-auto max-w-5xl">
          {view === 'hub' ? (
            <>
              <section className="text-center">
                <span className="inline-flex items-center rounded-full border border-[#e8a5a0]/40 bg-white/70 px-4 py-1.5 text-xs font-medium tracking-wide text-[#c97b76] backdrop-blur">
                  Your care space
                </span>
                <h1 className="font-display mx-auto mt-5 max-w-2xl text-3xl font-medium leading-tight tracking-tight text-[#4a4540] sm:text-5xl">
                  Appointment Search and Management
                </h1>
                <p className="mx-auto mt-4 max-w-xl text-base font-light leading-relaxed text-[#6b655d]">
                  Find care nearby or keep your doctor visits organized.
                </p>
              </section>

              <section
                aria-label="Appointment options"
                className="mt-10 grid gap-5 md:mt-12 md:grid-cols-2"
              >
                <button
                  type="button"
                  onClick={openDoctorSearch}
                  className="group flex min-h-64 flex-col items-start rounded-3xl border border-[#e9ded5] bg-white/80 p-7 text-left shadow-sm backdrop-blur transition-all duration-300 hover:-translate-y-1 hover:border-[#e8a5a0]/60 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76] focus-visible:ring-offset-2 focus-visible:ring-offset-[#fbf5f0] sm:p-9"
                >
                  <span className="mb-6 inline-flex rounded-2xl bg-[#f7e8e0] p-4 text-[#c97b76]">
                    <Stethoscope className="h-7 w-7" strokeWidth={1.7} />
                  </span>
                  <span className="font-display text-2xl font-medium tracking-tight text-[#4a4540]">
                    Find Nearby Doctors
                  </span>
                  <span className="mt-3 text-sm font-light leading-relaxed text-[#6b655d]">
                    Search for nearby gynecologists, pediatricians, and maternity clinics.
                  </span>
                  <ChevronRight className="mt-auto ml-auto h-5 w-5 text-[#c97b76] transition-transform group-hover:translate-x-1" />
                </button>

                <button
                  type="button"
                  onClick={() => setView('appointments')}
                  className="group flex min-h-64 flex-col items-start rounded-3xl border border-[#e9ded5] bg-white/80 p-7 text-left shadow-sm backdrop-blur transition-all duration-300 hover:-translate-y-1 hover:border-[#e8a5a0]/60 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76] focus-visible:ring-offset-2 focus-visible:ring-offset-[#fbf5f0] sm:p-9"
                >
                  <span className="mb-6 inline-flex rounded-2xl bg-[#f7e8e0] p-4 text-[#c97b76]">
                    <CalendarDays className="h-7 w-7" strokeWidth={1.7} />
                  </span>
                  <span className="font-display text-2xl font-medium tracking-tight text-[#4a4540]">
                    Manage Appointments
                  </span>
                  <span className="mt-3 text-sm font-light leading-relaxed text-[#6b655d]">
                    View, add, and track your upcoming and past doctor visits.
                  </span>
                  <ChevronRight className="mt-auto ml-auto h-5 w-5 text-[#c97b76] transition-transform group-hover:translate-x-1" />
                </button>
              </section>
            </>
          ) : (
            <section aria-label={doctorStep === 'selection' ? 'Choose a specialty' : 'Nearby doctor results'}>
              {doctorStep === 'selection' ? (
                <>
                  <button
                    type="button"
                    onClick={returnToAppointmentOptions}
                    className="inline-flex items-center gap-2 rounded-full border border-[#d8ccc2] bg-white/80 px-4 py-2.5 text-sm font-medium text-[#4a4540] transition-colors hover:border-[#c97b76] hover:text-[#c97b76] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76]"
                  >
                    <ArrowLeft className="h-4 w-4" strokeWidth={1.7} />
                    Back to appointment options
                  </button>

                  <div className="mt-8 text-center">
                    <span className="inline-flex items-center rounded-full border border-[#e8a5a0]/40 bg-white/70 px-4 py-1.5 text-xs font-medium tracking-wide text-[#c97b76] backdrop-blur">
                      Step 1 of 2
                    </span>
                    <h1 className="font-display mx-auto mt-5 text-3xl font-medium leading-tight tracking-tight text-[#4a4540] sm:text-5xl">
                      Find Nearby Doctors
                    </h1>
                  </div>

                  <form
                    onSubmit={handleSpecialistSubmit}
                    className="mx-auto mt-8 max-w-3xl rounded-3xl border border-[#e9ded5] bg-white/80 p-5 shadow-sm backdrop-blur sm:p-7"
                  >
                    <label htmlFor="doctor-symptoms" className="mb-2 block text-left text-sm font-medium text-[#4a4540]">
                      Describe your problem or symptoms (optional)
                    </label>
                    <div className="flex flex-col gap-3 sm:flex-row">
                      <input
                        id="doctor-symptoms"
                        type="text"
                        value={symptoms}
                        onChange={(event) => setSymptoms(event.target.value)}
                        placeholder="Share what kind of care you need"
                        className="min-w-0 flex-1 rounded-xl border border-[#e9ded5] bg-white/90 px-4 py-3 text-sm text-[#4a4540] outline-none transition placeholder:text-[#a59c92] focus:border-[#c97b76] focus:ring-2 focus:ring-[#e8a5a0]/30"
                      />
                      <button
                        type="submit"
                        disabled={isFindingSpecialist}
                        aria-busy={isFindingSpecialist}
                        className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[#c97b76] px-5 py-3 text-sm font-medium text-white transition-colors hover:bg-[#b96d68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76] focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-75"
                      >
                        {isFindingSpecialist && (
                          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
                        )}
                        {isFindingSpecialist ? 'Finding a specialist...' : 'Find Right Specialist'}
                      </button>
                    </div>
                  </form>
                  {triageError && (
                    <p role="alert" className="mx-auto mt-3 max-w-3xl rounded-xl border border-[#c97b76]/30 bg-[#fff4f1] px-4 py-3 text-sm leading-relaxed text-[#9c514c]">
                      {triageError}
                    </p>
                  )}

                  <div className="mx-auto mt-7 grid max-w-4xl gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Choose a care specialty">
                    {doctorCategories.map((category) => (
                      <button
                        key={category}
                        type="button"
                        onClick={() => selectCategory(category)}
                        className="group flex min-h-24 items-center justify-between gap-3 rounded-2xl border border-[#e9ded5] bg-white/80 px-5 py-4 text-left text-sm font-medium text-[#4a4540] shadow-sm backdrop-blur transition-all hover:-translate-y-0.5 hover:border-[#e8a5a0]/70 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76] focus-visible:ring-offset-2"
                      >
                        <span>{category}</span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-[#c97b76] transition-transform group-hover:translate-x-1" />
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      cancelNearbySearch();
                      setDoctorStep('selection');
                    }}
                    className="inline-flex items-center gap-2 rounded-full border border-[#d8ccc2] bg-white/80 px-4 py-2.5 text-sm font-medium text-[#4a4540] transition-colors hover:border-[#c97b76] hover:text-[#c97b76] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76]"
                  >
                    <ArrowLeft className="h-4 w-4" strokeWidth={1.7} />
                    Change specialty or symptoms
                  </button>

                  <div className="mt-8 text-center">
                    <span className="inline-flex items-center rounded-full border border-[#e8a5a0]/40 bg-white/70 px-4 py-1.5 text-xs font-medium tracking-wide text-[#c97b76] backdrop-blur">
                      {showAll ? 'All Maternity & Care' : selectedCategory}
                    </span>
                    <h1 className="font-display mx-auto mt-5 text-3xl font-medium leading-tight tracking-tight text-[#4a4540] sm:text-5xl">
                      Nearby care
                    </h1>
                    <p className="mx-auto mt-3 max-w-xl text-sm font-light leading-relaxed text-[#6b655d]">
                      Showing care options around {locationLabel}.
                    </p>
                  </div>

                  {triageNote && (
                    <div
                      role={triageNote.isUrgent ? 'alert' : 'status'}
                      className={`mx-auto mt-6 flex max-w-4xl items-start gap-3 rounded-2xl border px-5 py-4 shadow-sm ${
                        triageNote.isUrgent
                          ? 'border-amber-300 bg-amber-50/90 text-amber-950'
                          : 'border-[#e8a5a0]/40 bg-white/85 text-[#6b514b]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold">
                          {triageNote.isUrgent ? 'Urgent care recommendation' : 'Care suggestion'}
                        </p>
                        <p className="mt-1 text-sm leading-relaxed">{triageNote.reason}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTriageNote(null)}
                        aria-label="Dismiss care suggestion"
                        className="rounded-full p-1 transition-colors hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76]"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  <div className="mx-auto mt-7 flex max-w-4xl flex-col gap-3 sm:flex-row">
                    <form onSubmit={handleLocationSearch} className="min-w-0 flex-1">
                      <div className="flex gap-2">
                        <label className="relative min-w-0 flex-1">
                          <span className="sr-only">Search city or location</span>
                          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#a59c92]" />
                          <input
                            type="search"
                            value={locationSearch}
                            onChange={(event) => setLocationSearch(event.target.value)}
                            placeholder="Search city or location"
                            className="w-full rounded-xl border border-[#e9ded5] bg-white/85 py-3 pl-11 pr-4 text-sm text-[#4a4540] outline-none transition placeholder:text-[#a59c92] focus:border-[#c97b76] focus:ring-2 focus:ring-[#e8a5a0]/30"
                          />
                        </label>
                        <button
                          type="submit"
                          className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-[#c97b76] px-4 py-3 text-sm font-medium text-white transition-colors hover:bg-[#b96d68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76]"
                        >
                          <Search className="h-4 w-4" />
                          Search
                        </button>
                      </div>
                    </form>
                    <button
                      type="button"
                      onClick={requestCurrentLocation}
                      className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-[#d8ccc2] bg-white/85 px-5 py-3 text-sm font-medium text-[#4a4540] transition-colors hover:border-[#c97b76] hover:text-[#c97b76] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76]"
                    >
                      <MapPin className="h-4 w-4 text-[#c97b76]" />
                      Use My Location
                    </button>
                  </div>

                  <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
                    <h2 className="font-display text-xl font-medium tracking-tight text-[#4a4540] sm:text-2xl">
                      Clinics and hospitals
                    </h2>
                    {!isLoadingClinics && !searchError && (
                      <div className="flex items-center gap-3">
                        <span className="text-xs font-light text-[#8a8278]">
                          {visibleFacilities.length} nearby results
                        </span>
                        <button
                          type="button"
                          aria-pressed={isShowingAllFacilities}
                          disabled={!canToggleShowAll}
                          onClick={() => setShowAll((current) => !current)}
                          className="rounded-full border border-[#c97b76] bg-white/85 px-4 py-2 text-xs font-medium text-[#9c514c] transition-colors hover:bg-[#fff4f1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76] disabled:cursor-not-allowed disabled:opacity-70"
                        >
                          {canToggleShowAll
                            ? showAll
                              ? 'Show Specialty Results'
                              : `Show All (${allFacilities.length})`
                            : `Showing All (${allFacilities.length})`}
                        </button>
                      </div>
                    )}
                  </div>

                  {isLoadingClinics ? (
                    <div role="status" className="mt-4 flex items-center justify-center gap-3 rounded-2xl border border-[#e9ded5] bg-white/70 px-5 py-10 text-sm font-light text-[#6b655d]">
                      <span className="h-5 w-5 animate-spin rounded-full border-2 border-[#c97b76] border-t-transparent" />
                      Searching nearby hospitals, clinics, and doctors...
                    </div>
                  ) : searchError ? (
                    <p role="alert" className="mt-4 rounded-2xl border border-[#c97b76]/30 bg-[#fff4f1] px-5 py-6 text-center text-sm leading-relaxed text-[#9c514c]">
                      {searchError}
                    </p>
                  ) : (
                    <>
                      {automaticSpecialtyFallback && !showAll && (
                        <p role="status" className="mt-4 rounded-xl border border-[#e8a5a0]/30 bg-[#fff9f5] px-4 py-3 text-sm text-[#8a655f]">
                          No exact specialty tag found - showing all nearby hospitals &amp; clinics.
                        </p>
                      )}
                      {visibleFacilities.length > 0 ? (
                        <ul className="mt-4 grid gap-4">
                          {visibleFacilities.map((clinic) => (
                            <ClinicResultCard
                              key={clinic.id}
                              clinic={clinic}
                              onSave={() => saveClinicToAppointments(clinic)}
                            />
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-4 rounded-2xl border border-[#e9ded5] bg-white/70 px-5 py-8 text-center text-sm font-light text-[#6b655d]">
                          No nearby hospitals, clinics, or doctors were found. Try another location or specialty.
                        </p>
                      )}
                    </>
                  )}

                  <p className="mt-4 text-center text-xs font-light text-[#8a8278]">
                    Location and facility data ©{' '}
                    <a
                      href="https://www.openstreetmap.org/copyright"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline underline-offset-2 hover:text-[#c97b76]"
                    >
                      OpenStreetMap contributors
                    </a>
                  </p>

                  <button
                    type="button"
                    onClick={returnToAppointmentOptions}
                    className="mt-8 inline-flex items-center gap-2 rounded-full border border-[#d8ccc2] bg-white/80 px-5 py-3 text-sm font-medium text-[#4a4540] transition-colors hover:border-[#c97b76] hover:text-[#c97b76] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76] focus-visible:ring-offset-2"
                  >
                    <ArrowLeft className="h-4 w-4" strokeWidth={1.7} />
                    Back to appointment options
                  </button>
                </>
              )}
            </section>
          )}
        </div>
      </main>

      <footer className="relative z-10 border-t border-[#e9ded5] bg-white/40 px-6 py-6 text-center text-xs font-light text-[#8a8278] backdrop-blur sm:px-12">
        <p>Made with care for every mother.</p>
      </footer>
    </div>
  );
}
