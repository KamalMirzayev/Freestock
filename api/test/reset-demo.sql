-- Resets transactional demo data between e2e runs (local only).
delete from "AnnouncementRecipient"; delete from "AnnouncementCar"; delete from "Announcement";
delete from "LoginChallenge"; delete from "Session"; delete from "Sale"; delete from "Reservation";
update "Car" set status='AVAILABLE', "previousPrice"=null where status<>'REMOVED';
delete from "Dealer" where voen in ('1234567890', '1234509876'); delete from "AdminUser" where email='am.test@groupmotors.az'; delete from "AdminIpRule";
update "Dealer" set active=true, "blockedAt"=null, "blockedReason"=null, "failedLogins"=0, "lockedUntil"=null;
update "AdminUser" set "digestSeenOn"=null;
