from unittest.mock import patch

from specifyweb.backend.workbench.upload.parsing import WorkBenchParseFailure, parse_value
from specifyweb.backend.workbench.upload.scoping import extend_columnoptions
from specifyweb.backend.workbench.upload.upload import do_upload
from specifyweb.backend.workbench.upload.upload_plan_schema import parse_column_options
from specifyweb.backend.workbench.upload.upload_result import ParseFailures, Uploaded
from specifyweb.backend.workbench.upload.upload_table import UploadTable
from specifyweb.specify.api.crud import post_resource, put_resource
from specifyweb.specify.api.serializers import uri_for_model
from specifyweb.specify.models import Accession, Collectionobject, Splocalecontainer, Splocalecontaineritem
from specifyweb.specify.tests.test_api import ApiTests
from specifyweb.specify.utils.uiformatters import FormatMismatch, get_catalognumber_format


class TestCatalogNumberFormats(ApiTests):
    def setUp(self):
        super().setUp()
        resource = patch(
            "specifyweb.specify.utils.uiformatters.get_app_resource",
            return_value=(r"""
                <formats>
                  <format name="test" class="CollectionObject" fieldName="catalogNumber">
                    <field type="constant" size="8" value="MNHN-IC-"/>
                    <field type="numeric" size="9" inc="true"/>
                    <alternative><field type="regex" value="^MNHN-AC-1893-[0-9]{4}$"/></alternative>
                    <alternative><field type="regex" value="^MNHN-IC-[0-9]{1,8}$"/></alternative>
                    <alternative><field type="regex" value="^MNHN-IC-.+$"/></alternative>
                    <alternative><field type="regex" value="["/></alternative>
                  </format>
                </formats>
            """, "text/xml", None),
        )
        resource.start()
        self.addCleanup(resource.stop)

    def create_object(self, value):
        return post_resource(self.collection, self.agent, "collectionobject", {
            "collection": uri_for_model("collection", self.collection.id),
            "catalognumber": value,
        })

    def test_legacy_numbers_do_not_advance_the_primary_sequence(self):
        Collectionobject.objects.create(
            collection=self.collection,
            catalognumber="MNHN-IC-000123458",
        )
        short = self.create_object("MNHN-IC-99999999")
        legacy = self.create_object("MNHN-AC-1893-0412")
        self.assertEqual(short.catalognumber, "MNHN-IC-99999999")
        self.assertEqual(legacy.catalognumber, "MNHN-AC-1893-0412")
        generated = self.create_object("MNHN-IC-#########")
        self.assertEqual(generated.catalognumber, "MNHN-IC-000123459")

    def test_api_allows_editing_legacy_records_and_rejects_unlisted_changes(self):
        obj = Collectionobject.objects.create(
            collection=self.collection,
            catalognumber="MNHN-AC-1893-0412",
        )
        edited = put_resource(self.collection, self.agent, "collectionobject", obj.id, obj.version, {
            "remarks": "New determination",
            "catalognumber": obj.catalognumber,
        })
        self.assertEqual(edited.remarks, "New determination")
        updated = put_resource(self.collection, self.agent, "collectionobject", obj.id, edited.version, {
            "catalognumber": "MNHN-AC-1893-0413",
        })
        self.assertEqual(updated.catalognumber, "MNHN-AC-1893-0413")
        with self.assertRaises(FormatMismatch):
            put_resource(self.collection, self.agent, "collectionobject", obj.id, updated.version, {
                "catalognumber": "MNHN-AC-1893-41",
            })
        with self.assertRaises(FormatMismatch):
            self.create_object("MNHN-AC-1893-41")

    def test_workbench_preserves_an_alternative_number_and_rejects_partial_matches(self):
        options = extend_columnoptions(parse_column_options("Catalog Number"), self.collection,
                                       "CollectionObject", "catalognumber")
        alternative = parse_value("CollectionObject", "catalognumber", "MNHN-AC-1893-0412", options)
        self.assertEqual(alternative.upload, {"catalognumber": "MNHN-AC-1893-0412"})
        rejected = parse_value("CollectionObject", "catalognumber", "X-MNHN-AC-1893-0412", options)
        self.assertIsInstance(rejected, WorkBenchParseFailure)
        self.assertEqual(rejected.message, "formatMismatch")

    def test_workbench_numbers_blank_rows_in_order_without_reserving_during_validation(self):
        plan = UploadTable(
            name="Collectionobject",
            wbcols={"catalognumber": parse_column_options("Catalog Number")},
            static={}, toOne={}, toMany={},
        )
        rows = [
            {"Catalog Number": ""},
            {"Catalog Number": "MNHN-IC-99999999"},
            {"Catalog Number": "MNHN-AC-1893-41"},
            {"Catalog Number": ""},
        ]
        do_upload(self.collection, rows, plan, self.agent.id, no_commit=True)
        results = do_upload(self.collection, rows, plan, self.agent.id)
        numbers = []
        for result in results:
            if isinstance(result.record_result, Uploaded):
                obj = Collectionobject.objects.get(id=result.record_result.get_id())
                numbers.append(obj.catalognumber)
            else:
                self.assertIsInstance(result.record_result, ParseFailures)

        self.assertIsInstance(results[2].record_result, ParseFailures)
        self.assertEqual(numbers, ["MNHN-IC-000000001", "MNHN-IC-99999999", "MNHN-IC-000000002"])

    def test_invalid_alternative_is_skipped_and_primary_format_takes_precedence(self):
        formatter = get_catalognumber_format(self.collection, None, self.specifyuser)
        self.assertIsNotNone(formatter)
        self.assertEqual(len(formatter.alternatives), 3)
        self.assertIsNone(formatter.parse_input("MNHN-IC-99999999"))
        self.assertEqual(formatter.parse_input("MNHN-IC-000123458"), ("MNHN-IC-", "000123458"))
        with self.assertRaises(FormatMismatch):
            formatter.parse_input("MNHN-AC-1893-0412\n")

    def test_next_catalog_number_preview_does_not_reserve_a_number(self):
        self.create_object("MNHN-IC-99999999")
        self.client.force_login(self.specifyuser)
        for _ in range(2):
            response = self.client.get("/series/next_catalog_number/", {
                "formatter": "test",
                "placeholder": "MNHN-IC-#########",
            })
            self.assertEqual(response.json(), {"value": "MNHN-IC-000000001"})
        self.assertEqual(self.create_object("MNHN-IC-#########").catalognumber, "MNHN-IC-000000001")


class TestFieldFormats(ApiTests):
    def setUp(self):
        super().setUp()
        container = Splocalecontainer.objects.create(
            discipline=self.discipline, schematype=0, name="accession",
        )
        for name in ("accessionnumber", "text1"):
            Splocalecontaineritem.objects.create(container=container, name=name, format="AccDemo")
        resource = patch(
            "specifyweb.specify.utils.uiformatters.get_app_resource",
            return_value=("""
                <formats>
                  <format name="AccDemo" class="Accession" fieldName="accessionNumber">
                    <field type="constant" size="4" value="ACC-"/>
                    <field type="numeric" size="3" inc="true"/>
                    <alternative>
                      <field type="constant" size="4" value="OLD-"/>
                      <field type="numeric" size="3"/>
                    </alternative>
                  </format>
                </formats>
            """, "text/xml", None),
        )
        resource.start()
        self.addCleanup(resource.stop)
        Accession.objects.create(division=self.division, accessionnumber="ACC-500", text1="ACC-020")

    def test_preview_and_create_use_independent_sequences_per_field(self):
        self.client.force_login(self.specifyuser)
        response = self.client.get("/series/next_autonumber/", {
            "formatter": "AccDemo", "placeholder": "ACC-###",
        })
        self.assertEqual(response.json(), {"value": "ACC-501"})
        obj = post_resource(self.collection, self.agent, "accession", {
            "division": uri_for_model("division", self.division.id),
            "accessionnumber": "ACC-###", "text1": "ACC-###",
        })
        self.assertEqual((obj.accessionnumber, obj.text1), ("ACC-501", "ACC-021"))

    def test_reused_formatter_validates_the_edited_field(self):
        obj = post_resource(self.collection, self.agent, "accession", {
            "division": uri_for_model("division", self.division.id),
            "accessionnumber": "OLD-007", "text1": "OLD-008",
        })
        edited = put_resource(self.collection, self.agent, "accession", obj.id, obj.version, {
            "text1": "OLD-009",
        })
        self.assertEqual((edited.accessionnumber, edited.text1), ("OLD-007", "OLD-009"))
        for value in ("OLD-09", "ACC-###"):
            with self.assertRaises(FormatMismatch):
                put_resource(self.collection, self.agent, "accession", obj.id, edited.version, {
                    "text1": value,
                })

    def test_workbench_generates_a_blank_and_preserves_a_legacy_value(self):
        plan = UploadTable(
            name="Accession",
            wbcols={"accessionnumber": parse_column_options("Number"), "text1": parse_column_options("Code")},
            static={}, toOne={}, toMany={},
        )
        results = do_upload(self.collection, [{"Number": "", "Code": "OLD-007"}], plan, self.agent.id)
        self.assertIsInstance(results[0].record_result, Uploaded)
        obj = Accession.objects.get(id=results[0].record_result.get_id())
        self.assertEqual((obj.accessionnumber, obj.text1), ("ACC-501", "OLD-007"))
