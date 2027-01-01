import { useConf } from '@/composables/conf'

export interface AmapError {
  status: string
  info: string
  infocode: string
}

export interface AmapGeocode {
  status: string
  info: string
  infocode: string
  count: string
  geocodes: Array<{
    formatted_address: string
    country: string
    province: string
    citycode: string
    city: string
    district: string
    township: Array<any>
    neighborhood: {
      name: Array<any>
      type: Array<any>
    }
    building: {
      name: Array<any>
      type: Array<any>
    }
    adcode: string
    street: Array<any>
    number: Array<any>
    location: string
    level: string
  }>
}
export interface AmapDistance {
  status: string
  info: string
  infocode: string
  count: string
  results: Array<{
    origin_id: string
    dest_id: string
    distance: string
    duration: string
  }>
}
export interface AmapTransit {
  status: string
  info: string
  infocode: string
  count: string
  route?: {
    distance: string
    transits?: Array<{
      distance: string
      duration: string
    }>
  }
}
export interface AmapRegeo {
  status: string
  info: string
  infocode: string
  regeocode?: {
    addressComponent: {
      city: string | Array<any>
      province: string
      citycode: string
      adcode: string
    }
  }
}

export async function amapGeocode(
  address: string,
): Promise<AmapGeocode['geocodes'][number] | undefined> {
  const { formData } = useConf()
  const res = (await fetch(
    `https://restapi.amap.com/v3/geocode/geo?address=${address}&output=JSON&Key=${formData.amap.key}`,
  ).then((response) => response.json())) as AmapGeocode | AmapError
  if (res.status !== '1' || !('geocodes' in res)) {
    throw new Error(res.info)
  }
  return res.geocodes?.[0]
}

async function fetchDistance(
  origins: string,
  destination: string,
  type: number,
  key: string,
): Promise<AmapDistance | AmapError> {
  return fetch(
    `https://restapi.amap.com/v3/distance?origins=${origins}&destination=${destination}&type=${type}&output=JSON&Key=${key}`,
  ).then((r) => r.json())
}

function extractResult(res: AmapDistance | AmapError) {
  if (res.status === '1' && 'results' in res) {
    return {
      ok: true,
      distance: Number(res.results?.[0]?.distance),
      duration: Number(res.results?.[0]?.duration),
    }
  }
  return { ok: false, distance: 0, duration: 0 }
}

async function fetchRegeo(location: string, key: string): Promise<AmapRegeo | AmapError> {
  return fetch(
    `https://restapi.amap.com/v3/geocode/regeo?location=${location}&output=JSON&Key=${key}`,
  ).then((r) => r.json())
}

function getCityName(res: AmapRegeo | AmapError) {
  if (res.status !== '1' || !('regeocode' in res) || !res.regeocode) {
    return ''
  }
  const component = res.regeocode.addressComponent
  const city = Array.isArray(component.city) ? '' : component.city
  return city || component.province || component.citycode || component.adcode || ''
}

async function fetchTransit(
  origin: string,
  destination: string,
  city: string,
  cityd: string,
  key: string,
): Promise<AmapTransit | AmapError> {
  return fetch(
    `https://restapi.amap.com/v3/direction/transit/integrated?origin=${origin}&destination=${destination}&city=${city}&cityd=${cityd}&strategy=0&nightflag=0&output=JSON&Key=${key}`,
  ).then((r) => r.json())
}

function extractTransitResult(res: AmapTransit | AmapError) {
  if (res.status === '1' && 'route' in res && res.route?.transits?.length) {
    const transit = res.route.transits[0]
    return {
      ok: true,
      distance: Number(transit?.distance ?? 0),
      duration: Number(transit?.duration ?? 0),
    }
  }
  return { ok: false, distance: 0, duration: 0 }
}

export async function amapTransit(destination: string, destinationCity = '') {
  const { formData } = useConf()
  const { origins, key } = formData.amap

  let originCity = ''
  try {
    originCity = getCityName(await fetchRegeo(origins, key))
  } catch {
    // 逆地理编码失败时回退使用终点城市
  }
  const city = originCity || destinationCity
  const cityd = destinationCity || originCity
  if (!city || !cityd) {
    return { ok: false, distance: 0, duration: 0 }
  }
  try {
    return extractTransitResult(await fetchTransit(origins, destination, city, cityd, key))
  } catch {
    return { ok: false, distance: 0, duration: 0 }
  }
}

export async function amapDistance(destination: string, destinationCity = '') {
  const { formData } = useConf()
  const { origins, key, transitDistance, transitDuration } = formData.amap
  const enableTransit = transitDistance > 0 || transitDuration > 0

  const [res0, res1, res3, resTransit] = await Promise.all([
    fetchDistance(origins, destination, 0, key),
    fetchDistance(origins, destination, 1, key),
    fetchDistance(origins, destination, 3, key),
    enableTransit
      ? amapTransit(destination, destinationCity)
      : Promise.resolve({ ok: false, distance: 0, duration: 0 }),
  ])

  return {
    straight: extractResult(res0),
    driving: extractResult(res1),
    walking: extractResult(res3),
    transit: resTransit,
  }
}
