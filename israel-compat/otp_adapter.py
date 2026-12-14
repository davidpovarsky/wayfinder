"""Real MOT planner response -> OpenTripPlanner 1.x shape for Wayfinder.

No invented itineraries, predictions, stop times or geometry.
"""
from __future__ import annotations
import math
from datetime import datetime, timezone
from urllib.parse import parse_qs


def ms(value):
    if not value:
        return None
    try:
        d=datetime.fromisoformat(str(value).replace("Z","+00:00"))
        if d.tzinfo is None:
            # Ministry of Transport's local-time timestamps follow Asia/Jerusalem.
            from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
            try:
                local_zone=ZoneInfo("Asia/Jerusalem")
            except ZoneInfoNotFoundError:
                # Windows may lack the IANA tzdata package. Oracle has tzdata.
                local_zone=datetime.now().astimezone().tzinfo
            d=d.replace(tzinfo=local_zone)
        return int(d.timestamp()*1000)
    except (ValueError, TypeError, OverflowError):
        return None


def place(raw, fallback):
    raw=raw or {}
    loc=raw.get("location") or {}
    code=raw.get("code")
    return {
        "name":str(raw.get("name") or fallback.get("name") or ""),
        "lat":float(loc.get("lat") or fallback.get("lat") or 0),
        "lon":float(loc.get("lng") or fallback.get("lon") or 0),
        "vertexType":"STOP" if code else "NORMAL",
        **({"stopId":"mot:stop:"+str(code),"stopCode":str(code)} if code else {})
    }


def map_response(raw, origin, destination, decode_polyline, encode_polyline):
    """Port of IsraelMOT/OTPAdapter/MOTItineraryMapper.swift's verified contract."""
    mapped=[]
    for route in raw if isinstance(raw,list) else []:
        sections=route.get("sections") or []
        legs=[]
        walk_time=transit_time=0
        walk_distance=0.0
        valid=True
        for section in sections:
            departure=section.get("departure") or {}
            arrival=section.get("arrival") or {}
            start=ms(departure.get("time"))
            end=ms(arrival.get("time"))
            if start is None or end is None or end < start:
                valid=False
                break
            kind=str(section.get("type") or "").lower()
            transport=section.get("transport") or {}
            is_walk=kind in ("walk","walking","pedestrian")
            # MOT section.type is usually "transit"; vehicle type comes from
            # transport.mode, not the section kind.
            vehicle_kind=str(transport.get("mode") or kind).lower()
            mode=("WALK" if is_walk else
                  "TRAM" if vehicle_kind in ("light_rail","lightrail","light-rail","tram") else
                  "RAIL" if vehicle_kind in ("train","regionaltrain","regional_train") else
                  "BUS")
            line_number=(str(transport.get("shortName") or transport.get("name") or "").strip()
                         if not is_walk else "")
            route_code=transport.get("routeId")
            travel=section.get("travelSummary") or {}
            duration=int(travel.get("duration") or (end-start)//1000)
            distance=float(travel.get("length") or 0)
            if is_walk:
                walk_time+=duration
                walk_distance+=distance
            else: transit_time+=duration
            geom=encode_polyline(decode_polyline(section.get("polyline")))
            source=place(departure.get("place"),origin)
            target=place(arrival.get("place"),destination)
            def stop_step(step):
                return {"streetName":str(step.get("instruction") or ""),
                        "distance":float(step.get("length") or 0),
                        "relativeDirection": ("LEFT" if str(step.get("direction")).lower()=="left"
                                              else "RIGHT" if str(step.get("direction")).lower()=="right"
                                              else "DEPART"),
                        "lat":source["lat"],"lon":source["lon"]}
            legs.append({
                "startTime":start,"endTime":end,"mode":mode,"transitLeg":not is_walk,
                "duration":duration,"distance":distance,
                "route":line_number or None,
                # Wayfinder's route badge reads routeShortName, NOT "route".
                "routeShortName":line_number or None,
                "routeLongName":transport.get("longName"),
                "routeId":("mot:route:"+str(route_code) if route_code is not None else None),
                "headsign":transport.get("headsign"),
                "routeType":0 if mode=="TRAM" else 2 if mode=="RAIL" else 3,
                "routeColor":str(transport.get("color") or "#1565C0").lstrip("#"),
                "routeTextColor":"FFFFFF",
                "from":source,"to":target,"agencyName":(section.get("agency") or {}).get("name"),
                "legGeometry":{"points":geom,"length":len(decode_polyline(section.get("polyline")))},
                "steps":[stop_step(step) for step in section.get("actions") or []],
                "intermediateStops":[place(v.get("departure",{}).get("place"),source)
                                     for v in section.get("intermediateStops") or []],
                "realTime":bool((departure.get("nextStopsTimes") or [{}])[0].get("isRealTime",False)),
                "departureDelay":0,"arrivalDelay":0
            })
        if not valid or not legs:
            continue
        duration=max((legs[-1]["endTime"]-legs[0]["startTime"])//1000,walk_time+transit_time)
        transit_count=sum(1 for l in legs if l["transitLeg"])
        mapped.append({
            "duration":duration,"startTime":legs[0]["startTime"],"endTime":legs[-1]["endTime"],
            "walkTime":walk_time,"transitTime":transit_time,
            "waitingTime":max(duration-walk_time-transit_time,0),
            "walkDistance":walk_distance,"transfers":max(transit_count-1,0),
            "walkLimitExceeded":False,"elevationLost":0,"elevationGained":0,"legs":legs
        })
    return {"requestParameters":{},"plan":{"date":mapped[0]["startTime"] if mapped else 0,
            "from":place({},origin),"to":place({},destination),"itineraries":mapped}}


def parse_coord(value):
    raw=str(value or "")
    parts=raw.split(",")
    if len(parts)!=2:raise ValueError("fromPlace/toPlace must be lat,lon")
    lat,lon=map(float,parts)
    if not (-90<=lat<=90 and -180<=lon<=180):raise ValueError("Coordinates out of range")
    return {"lat":lat,"lon":lon}


def request_payload(q):
    """Build correct MOT GetRoutes request from the Wayfinder OTP query."""
    origin=parse_coord(q.get("fromPlace",[""])[0])
    destination=parse_coord(q.get("toPlace",[""])[0])
    from datetime import datetime
    from zoneinfo import ZoneInfo
    try: tz=ZoneInfo("Asia/Jerusalem")
    except Exception: tz=datetime.now().astimezone().tzinfo
    now=datetime.now(tz)
    raw_date=q.get("date",[""])[0]
    raw_time=q.get("time",[""])[0]
    try:
        if raw_date and raw_time:
            t=datetime.strptime(raw_date+" "+raw_time,"%m-%d-%Y %I:%M %p")
            t=t.replace(tzinfo=tz)
        else:t=now
    except ValueError as exc:
        raise ValueError("Invalid journey date/time") from exc
    if "_segment_at" in q:
        value=datetime.fromisoformat(q["_segment_at"][0])
        if value.utcoffset() is None:raise ValueError("Invalid segment time")
        t=value.astimezone(tz)
    # The MOT backend requires BOTH optional time keys and route.stop explicitly
    # present as JSON null, matching the working iOS GetRoutesRequestDTO.
    # Match the official passenger client and TransitIL 2.0.2: the selected
    # Jerusalem clock is an instant on the wire, serialized like Date.toJSON().
    # Do not drop the offset or the milliseconds when connecting waypoints.
    arriving=q.get("arriveBy",["false"])[0]=="true"
    planner_time=t.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00","Z")
    options={
        "isAccessible":q.get("wheelchair",["false"])[0]=="true",
        "changes":True,
        "transportations":["bus","privateBus","lightRail","regionalTrain"],
        "sortBy":0,"maxTravelTime":600,"maxWalkTime":120,
        "transportationsForInitialUse":["bus","carmelit","lightRail","publicTaxi","rahbalit","train"],
        "arrivalTime":planner_time if arriving else None,
        "departureTime":None if arriving else planner_time,
    }
    address=lambda p,label:{"addressDetails":{"label":label},
                             "coordinates":{"lat":p["lat"],"lng":p["lon"]}}
    body={"route":{"origin":address(origin,"Origin"),
                   "destination":address(destination,"Destination"),
                   "stop":None,"options":options},
          "returnedRouteOptions":{"language":"he",
                                  "isFutureSearch":arriving or t.timestamp()>now.timestamp()+60*60}}
    return origin,destination,body


def plan_with_waypoints(q, fetch, decode_polyline, encode_polyline):
    """Bounded, ordered waypoint planning using actual MOT segment responses."""
    q=dict(q)
    q.pop("_segment_at",None)
    via=q.pop("via",[])
    if len(via)>3:raise ValueError("At most three waypoints")
    for v in via:parse_coord(v)
    rank=q.pop("rank_by",[None])[0]
    if rank is not None and rank not in ("arrival_time","duration","transfers","walking"):
        raise ValueError("Invalid rank_by")
    limit=q.pop("max_results",[None])[0]
    if limit is not None and str(limit) not in ("1","2","3","4","5"):
        raise ValueError("Invalid max_results")
    def direct(params):
        o,d,body=request_payload(params)
        raw=fetch(body)
        if not isinstance(raw,list):raise ValueError("Invalid MOT itinerary list")
        return map_response(raw,o,d,decode_polyline,encode_polyline)
    if not via:
        result=direct(q)
        items=result["plan"]["itineraries"]
        if rank:
            field={"arrival_time":"endTime","duration":"duration","transfers":"transfers","walking":"walkDistance"}[rank]
            items.sort(key=lambda item:item[field])
        if limit is not None:result["plan"]["itineraries"]=items[:int(limit)]
        return result
    origin,destination,body=request_payload(q)
    arriving=q.get("arriveBy",["false"])[0]=="true"
    key="arrivalTime" if arriving else "departureTime"
    boundary=int(datetime.fromisoformat(body["route"]["options"][key].replace("Z","+00:00")).timestamp()*1000)
    points=[q["fromPlace"][0],*via,q["toPlace"][0]]
    segments=list(zip(points,points[1:]))
    if arriving:segments.reverse()
    selected=[]
    for a,b in segments:
        req={**q,"fromPlace":[a],"toPlace":[b],
             "_segment_at":[datetime.fromtimestamp(boundary/1000,timezone.utc).isoformat()]}
        response=direct(req)
        candidates=[i for i in response["plan"]["itineraries"]
                    if (i["endTime"]<=boundary if arriving else i["startTime"]>=boundary)]
        if not candidates:
            return {"requestParameters":{},"plan":{"date":0,"from":place({},origin),"to":place({},destination),"itineraries":[]},
                    "warnings":["No complete itinerary satisfies every ordered waypoint."]}
        item=max(candidates,key=lambda i:i["startTime"]) if arriving else min(candidates,key=lambda i:i["endTime"])
        selected.append(item)
        boundary=item["startTime"] if arriving else item["endTime"]
    if arriving:selected.reverse()
    legs=[leg for i in selected for leg in i["legs"]]
    start,end=selected[0]["startTime"],selected[-1]["endTime"]
    duration=(end-start)//1000
    walk=sum(i["walkTime"] for i in selected)
    transit=sum(i["transitTime"] for i in selected)
    itinerary={"duration":duration,"startTime":start,"endTime":end,"walkTime":walk,"transitTime":transit,
               "waitingTime":max(0,duration-walk-transit),"walkDistance":sum(i["walkDistance"] for i in selected),
               "transfers":max(0,sum(l["transitLeg"] for l in legs)-1),"walkLimitExceeded":any(i["walkLimitExceeded"] for i in selected),
               "elevationLost":0,"elevationGained":0,"legs":legs}
    return {"requestParameters":{},"plan":{"date":start,"from":place({},origin),"to":place({},destination),"itineraries":[itinerary]},
            "warnings":["Ordered waypoints are planned as connected segments; one feasible itinerary is returned."]}
