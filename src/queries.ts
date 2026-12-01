export const PRODUCTS_QUERY = `query Products($destinations: [InputCoordinate!]!, $pickup: InputCoordinate!, $payment: InputPayment, $paymentProfileUUID: String, $profileType: String, $profileUUID: String, $includeRecommended: Boolean = false, $isHcv: Boolean) {
  products(
    destinations: $destinations
    pickup: $pickup
    payment: $payment
    paymentProfileUUID: $paymentProfileUUID
    profileType: $profileType
    profileUUID: $profileUUID
    includeRecommended: $includeRecommended
    isHcv: $isHcv
  ) {
    defaultVVID
    productsUnavailableMessage
    tiers {
      title
      products {
        id
        displayName
        description
        isAvailable
        is3p
        cityID
        productUuid
        parentProductUuid
        productClassificationTypeName
        estimatedTripTime
        etaInMin
        etaStringShort
        currencyCode
        fares {
          fare
          fareAmountE5
          capacity
          hasPromo
          preAdjustmentValue
          meta
        }
      }
    }
  }
}`;

export const GET_STATUS_QUERY = `query GetStatus($latitude: Float!, $longitude: Float!) {
  status(latitude: $latitude, longitude: $longitude) {
    clientStatus
    pollingIntervalMs
    nearbyVehicles { id etaInMin etaStringShort }
    trip {
      clientStatus
      fareString
      eta
      etaStringShort
      etaToDestination
      statusMessage { title subtitle detailMode }
      driver { status }
    }
  }
}`;

export const PUDO_REFINEMENT_QUERY = `query PudoLocationRefinement($pickup: InputRVWebCommonCoordinate!, $vvid: Int!, $id: String, $provider: String, $source: EnumRVWebCommonLocationSource) {
  pudoLocationRefinement(pickup: $pickup, vvid: $vvid, id: $id, provider: $provider, source: $source) {
    locations {
      accessPoints {
        uuid
        provider
        shouldGeneratePickupDispatchPin
      }
    }
  }
}`;

export const GET_PRE_PLUS_ONES_QUERY = `query GetPrePlusOnesData($pickup: InputCoordinate!, $vvid: Int!, $skipVenue: Boolean!) {
  venue(pickup: $pickup, vvid: $vvid) @skip(if: $skipVenue) { id }
  ftux(pickup: $pickup, vvid: $vvid) { __typename }
}`;

export const TRIP_REQUEST_MUTATION = `mutation TripRequest($attribution: InputAttribution, $capacity: Int, $delegateID: String, $destinations: [InputLocation!]!, $flightID: String, $guest: InputRVWebCommonBounceGuest, $itemDelivery: InputItemDelivery, $tapToRideMeta: InputTapToRideMeta, $tippingSpec: InputTippingSpec, $locationSource: EnumLocationSource, $meta: String!, $origin: InputOrigin!, $payment: InputTripPayment!, $pickupTimeMsec: Float, $type: EnumTripRequestType!, $hcvInfo: InputHCVInfo, $hourlyInfo: InputHourlyInfo, $vehicleView: InputVehicleView!, $waypointSpecs: [InputWaypointSpec!], $weChatTmsID: String, $riderPreferences: InputTripRequestRiderPreferences, $reservationJobPreferences: InputReservationJobPreferences) {
  tripRequest(
    attribution: $attribution
    capacity: $capacity
    delegateID: $delegateID
    destinations: $destinations
    flightID: $flightID
    guest: $guest
    hcvInfo: $hcvInfo
    hourlyInfo: $hourlyInfo
    itemDelivery: $itemDelivery
    tapToRideMeta: $tapToRideMeta
    tippingSpec: $tippingSpec
    locationSource: $locationSource
    meta: $meta
    origin: $origin
    payment: $payment
    pickupTimeMsec: $pickupTimeMsec
    riderPreferences: $riderPreferences
    reservationJobPreferences: $reservationJobPreferences
    type: $type
    vehicleView: $vehicleView
    waypointSpecs: $waypointSpecs
    weChatTmsID: $weChatTmsID
  ) {
    errorCode
    errorKey
    uuid
  }
}`;
