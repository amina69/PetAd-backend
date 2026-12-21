# Geographic adoption analytics

The admin endpoint groups active listings by normalized country, state and city.
Demand counts distinct adopters who requested a pet in that listing region, not
the adopters' home regions. Regions with fewer than five listings are suppressed;
regions with one to four interested adopters are also suppressed. No coordinates
or exact addresses are read or returned. A demand count greater than the listing
count is an exploratory underserved-region indicator, not a formal forecast.
Distance is reported as unavailable because there is no privacy-reviewed adopter
coordinate source in the current schema.
