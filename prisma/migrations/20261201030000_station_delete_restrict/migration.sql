-- DropForeignKey
ALTER TABLE "connectors" DROP CONSTRAINT "connectors_station_id_fkey";

-- AddForeignKey
ALTER TABLE "connectors" ADD CONSTRAINT "connectors_station_id_fkey" FOREIGN KEY ("station_id") REFERENCES "stations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
