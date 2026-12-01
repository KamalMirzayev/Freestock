-- Resets transactional demo data between e2e runs (local only).
delete from "AnnouncementRecipient"; delete from "AnnouncementCar"; delete from "Announcement";
delete from "LoginChallenge"; delete from "Session"; delete from "Sale"; delete from "Reservation";
update "Car" set status='AVAILABLE', "previousPrice"=null where status<>'REMOVED';
delete from "QueueEntry"; delete from "PriceRequest"; delete from "Favorite"; delete from "WaitlistEntry"; delete from "ApiKey";
delete from "ImportBatch" where source='API'; delete from "Car" where vin like 'JTMAPX%';
delete from "Dealer" where voen in ('1234567890', '1234509876'); delete from "AdminUser" where email in ('am.test@groupmotors.az', 'approver.test@groupmotors.az'); delete from "AdminIpRule";
update "Dealer" set active=true, "blockedAt"=null, "blockedReason"=null, "failedLogins"=0, "lockedUntil"=null, "riskExempt"=false, "lastLoginAt"=null, "prevLoginAt"=null, "savedSearches"='[]';
update "AdminUser" set "digestSeenOn"=null, "digestEmail"=false, escalations=false;
